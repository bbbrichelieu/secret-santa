// Backend tests: run with `npm test`.
// Exercises the draw rules and the API through a real local Netlify Blobs server.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { drawNames } from '../lib/draw.mjs';

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log('  ok', name);
};

// ---------- draw ----------
await test('draw: everyone gives once and receives once, never themselves', () => {
  for (let n = 3; n <= 30; n++) {
    const ids = Array.from({ length: n }, (_, i) => 'p' + i);
    for (let t = 0; t < 30; t++) {
      const a = drawNames(ids);
      assert.equal(Object.keys(a).length, n);
      assert.equal(new Set(Object.values(a)).size, n);
      for (const [g, r] of Object.entries(a)) assert.notEqual(g, r);
    }
  }
});

await test('draw: rules are honored both ways', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const rules = [['a', 'b'], ['c', 'd'], ['e', 'f']];
  for (let t = 0; t < 300; t++) {
    const a = drawNames(ids, rules);
    for (const [x, y] of rules) {
      assert.notEqual(a[x], y);
      assert.notEqual(a[y], x);
    }
  }
});

await test('draw: avoids mutual pairs when possible', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (let t = 0; t < 300; t++) {
    const a = drawNames(ids);
    for (const [g, r] of Object.entries(a)) assert.notEqual(a[r], g, 'mutual pair found');
  }
});

await test('draw: impossible rules give a clear error', () => {
  assert.throws(() => drawNames(['a', 'b', 'c'], [['a', 'b'], ['a', 'c']]), /nobody to draw/);
  assert.throws(() => drawNames(['a', 'b']), /at least 3/);
});

await test('draw: every valid match shows up over many draws (fair spread)', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const seen = new Set();
  for (let t = 0; t < 2000; t++) for (const [g, r] of Object.entries(drawNames(ids))) seen.add(g + r);
  assert.equal(seen.size, 12); // 4 people x 3 possible receivers each
});

// ---------- API through a local Netlify Blobs server ----------
const dir = mkdtempSync(join(tmpdir(), 'santa-blobs-'));
const token = 'test-token';
const server = new BlobsServer({ directory: dir, port: 0, token });
const { port } = await server.start();
const base = `http://localhost:${port}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(
  JSON.stringify({ edgeURL: base, uncachedEdgeURL: base, token, siteID: 'local-site' })
).toString('base64');

const { default: handler } = await import('../netlify/functions/api.mjs');
const { cleanupExpired, phoneEraseDate, listsOpenAt } = await import('../lib/core.mjs');
const { blobStore } = await import('../lib/blob-store.mjs');
const LIVE = { ip: '203.0.113.7', deploy: { context: 'production' } };
async function call(method, path, key, body, context = LIVE, claimer = '') {
  const res = await handler(
    new Request('http://localhost/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}), ...(claimer ? { 'x-claimer': claimer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }),
    context
  );
  return { status: res.status, data: await res.json() };
}

let admin, orgKey, view;

await test('api: create an exchange with the organizer playing', async () => {
  const r = await call('POST', '/groups', null, {
    name: 'Family Christmas',
    budget: '25',
    date: '2026-12-20',
    place: "Grandma's house",
    organizerName: 'Blaise',
    organizerPhone: '(714) 555-0100',
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  admin = r.data.adminKey;
  orgKey = r.data.organizerKey;
  assert.ok(admin && orgKey);
});

await test('api: bad phone numbers get a helpful error', async () => {
  const r = await call('POST', '/admin/people', admin, { name: 'Oops', phone: '555' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /phone number for Oops/);
});

await test('api: add people, duplicate names refused', async () => {
  for (const [name, phone] of [['Maria', '714-555-0101'], ['Alex', '7145550102'], ['Jordan', '+1 714 555 0103'], ['Priya', '']]) {
    const r = await call('POST', '/admin/people', admin, { name, phone });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    view = r.data;
  }
  assert.equal(view.people.length, 5);
  assert.equal(view.people.find((p) => p.name === 'Maria').phone, '+17145550101');
  assert.equal(view.people.find((p) => p.name === 'Priya').phone, '');
  const dupe = await call('POST', '/admin/people', admin, { name: 'maria', phone: '' });
  assert.equal(dupe.status, 400);
});

const idOf = (name) => view.people.find((p) => p.name === name).id;
const keyOf = (name) => view.people.find((p) => p.name === name).key;

await test('api: rules save, and nonsense rules are dropped', async () => {
  const r = await call('PUT', '/admin/rules', admin, {
    rules: [[idOf('Maria'), idOf('Alex')], [idOf('Alex'), idOf('Maria')], ['nope', idOf('Alex')], [idOf('Jordan'), idOf('Jordan')]],
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.rules.length, 1);
});

await test('api: before the draw, a person sees no match', async () => {
  const r = await call('GET', '/me', keyOf('Maria'));
  assert.equal(r.status, 200);
  assert.equal(r.data.giftee, null);
  assert.equal(r.data.me.name, 'Maria');
});

await test('api: wish lists save and get cleaned up', async () => {
  const r = await call('PUT', '/me/wish', keyOf('Alex'), {
    wish: {
      items: [
        { title: 'Wool socks', link: 'amazon.com/socks', price: '$18.50', note: 'size L' },
        { title: '', link: 'x' },
        { title: 'Bad link', link: 'javascript:alert(1)' },
      ],
      likes: ['cozy', 'coffee', 'cozy'],
      sizes: { top: 'L', shoe: '10' },
      favorites: { drink: 'Oat latte' },
    },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.wish.items.length, 2);
  assert.equal(r.data.wish.items[0].link, 'https://amazon.com/socks');
  assert.equal(r.data.wish.items[0].price, 18.5);
  assert.equal(r.data.wish.items[1].link, '');
  assert.deepEqual(r.data.wish.likes, ['cozy', 'coffee']);
  assert.match(r.data.wish.items[0].addedAt, /^\d{4}-\d{2}-\d{2}T/);
});

await test('api: an idea keeps the time it was first added when the list is saved again', async () => {
  const first = await call('GET', '/me', keyOf('Alex'));
  const items = first.data.wish.items;
  const stamp = items[0].addedAt;
  const again = await call('PUT', '/me/wish', keyOf('Alex'), { wish: { ...first.data.wish, items } });
  assert.equal(again.data.wish.items[0].addedAt, stamp);
  const future = await call('PUT', '/me/wish', keyOf('Alex'), { wish: { ...first.data.wish, items: [...items.slice(0, 2)].map((it, i) => (i === 1 ? { ...it, addedAt: '2099-01-01T00:00:00.000Z' } : it)) } });
  assert.notEqual(future.data.wish.items[1].addedAt, '2099-01-01T00:00:00.000Z');
});

let assignments = {};
await test('api: draw, and each person sees only their own match', async () => {
  const r = await call('POST', '/admin/draw', admin);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.group.drawnAt);
  // The organizer view must never contain the matches.
  const text = JSON.stringify(r.data);
  assert.ok(!text.includes('assignments'));
  assert.ok(!('giftee' in r.data));

  const names = view.people.map((p) => p.name);
  for (const name of names) {
    const me = await call('GET', '/me', keyOf(name));
    assert.equal(me.status, 200);
    assert.ok(me.data.giftee, `${name} has a giftee`);
    assert.notEqual(me.data.giftee.name, name);
    assignments[name] = me.data.giftee.name;
    // Nobody learns who their own Santa is.
    assert.ok(!JSON.stringify(me.data).includes('santaName'));
  }
  assert.equal(new Set(Object.values(assignments)).size, names.length);
  assert.notEqual(assignments.Maria, 'Alex');
  assert.notEqual(assignments.Alex, 'Maria');
});

await test("api: a Santa sees their giftee's wish list", async () => {
  const santa = Object.keys(assignments).find((n) => assignments[n] === 'Alex');
  const r = await call('GET', '/me', keyOf(santa));
  assert.equal(r.data.giftee.wish.items[0].title, 'Wool socks');
});

await test('api: anonymous notes go both ways without revealing the Santa', async () => {
  const santa = Object.keys(assignments).find((n) => assignments[n] === 'Jordan');
  const ask = await call('POST', '/me/message', keyOf(santa), { to: 'giftee', text: 'Hoodie or sweater?' });
  assert.equal(ask.status, 200);
  const jordan = await call('GET', '/me', keyOf('Jordan'));
  assert.equal(jordan.data.withSanta.length, 1);
  assert.equal(jordan.data.withSanta[0].by, 'santa');
  assert.ok(!JSON.stringify(jordan.data.withSanta).includes(santa));
  const reply = await call('POST', '/me/message', keyOf('Jordan'), { to: 'santa', text: 'Hoodie!' });
  assert.equal(reply.data.messages.length, 2);
  const back = await call('GET', '/me', keyOf(santa));
  assert.equal(back.data.withGiftee[1].text, 'Hoodie!');
});

await test('api: opening a letter and texting show up for the organizer', async () => {
  await call('POST', '/me/opened', keyOf('Maria'));
  const r = await call('POST', '/admin/mark', admin, { personId: idOf('Maria'), kind: 'letter' });
  const maria = r.data.people.find((p) => p.name === 'Maria');
  assert.ok(maria.openedAt && maria.letterSentAt);
  const alex = r.data.people.find((p) => p.name === 'Alex');
  assert.equal(alex.wishItems, 2);
});

await test('api: adding someone after the draw clears it (and the notes)', async () => {
  const r = await call('POST', '/admin/people', admin, { name: 'Sam', phone: '' });
  assert.equal(r.data.drawReset, true);
  assert.equal(r.data.group.drawnAt, null);
  view = r.data;
  const me = await call('GET', '/me', keyOf('Jordan'));
  assert.equal(me.data.giftee, null);
  assert.equal(me.data.withSanta.length, 0);
});

await test('api: wrong keys are refused', async () => {
  assert.equal((await call('GET', '/admin', 'nope')).status, 404);
  assert.equal((await call('GET', '/me', 'nope')).status, 404);
  assert.equal((await call('GET', '/admin', keyOf('Maria'))).status, 404); // a person key is not an organizer key
  assert.equal((await call('GET', '/me')).status, 401);
});

await test('api: removing a person removes their link', async () => {
  const samKey = keyOf('Sam');
  const r = await call('DELETE', `/admin/people/${idOf('Sam')}`, admin);
  assert.equal(r.data.people.length, 5);
  assert.equal((await call('GET', '/me', samKey)).status, 404);
});

// ---------- public-ready features ----------
await test('dates: phones erased 30 days after the exchange day; lists open the morning after', () => {
  assert.equal(phoneEraseDate({ date: '2026-12-20', createdAt: '2026-11-01T00:00:00.000Z' }), '2027-01-19');
  assert.equal(phoneEraseDate({ date: '', createdAt: '2026-11-01T08:00:00.000Z' }), '2027-03-01');
  assert.equal(listsOpenAt({ date: '2026-12-20' }), '2026-12-21T12:00:00.000Z');
  assert.equal(listsOpenAt({ date: '' }), null);
  assert.equal(listsOpenAt({ date: '2026-12-20', listsOpenedAt: '2026-12-01T00:00:00.000Z' }), '2026-12-01T00:00:00.000Z');
});

await test('cleanup: erases old phone numbers, keeps the lists, deletes only idle exchanges', async () => {
  const ctx = { ip: '198.51.100.1', deploy: { context: 'production' } };
  const old = await call('POST', '/groups', null, { name: 'Last year', organizerName: 'Pat', organizerPhone: '7145550199', date: '2025-12-20' }, ctx);
  const added = await call('POST', '/admin/people', old.data.adminKey, { name: 'Lee', phone: '7145550198' });
  const lee = added.data.people.find((p) => p.name === 'Lee');
  await call('PUT', '/me/wish', lee.key, { wish: { items: [{ title: 'Scarf' }] } });
  // A year from now nothing has visited "Last year" since today, so a year + a day later it goes.
  let r = await cleanupExpired(blobStore('secret-santa'), new Date('2026-11-23T12:00:00Z'));
  const after = await call('GET', '/admin', old.data.adminKey);
  assert.equal(after.status, 200, 'recently visited, so kept');
  assert.ok(after.data.people.every((p) => p.phone === ''), 'phone numbers erased');
  assert.equal(after.data.group.organizerPhone, '');
  assert.equal(after.data.people.find((p) => p.name === 'Lee').wishItems, 1, 'wish list kept');
  r = await cleanupExpired(blobStore('secret-santa'), new Date(Date.now() + 366 * 86400000));
  assert.ok(r.deleted >= 1);
  assert.equal((await call('GET', '/admin', old.data.adminKey)).status, 404, 'idle a year, so deleted');
});

await test('api: the organizer can delete an exchange, and every link stops working', async () => {
  const g = await call('POST', '/groups', null, { name: 'Office', organizerName: 'Sam', organizerPhone: '' }, { ip: '198.51.100.2', deploy: { context: 'production' } });
  let v;
  for (const name of ['Ana', 'Ben', 'Cy']) v = (await call('POST', '/admin/people', g.data.adminKey, { name, phone: '' })).data;
  await call('PUT', '/me/wish', v.people[1].key, { wish: { items: [{ title: 'Mug' }] } });
  await call('POST', '/admin/draw', g.data.adminKey);
  const store = blobStore('secret-santa');
  const before = (await store.list('')).length;
  const r = await call('DELETE', '/admin', g.data.adminKey);
  assert.equal(r.data.deleted, true);
  assert.equal((await call('GET', '/admin', g.data.adminKey)).status, 404);
  for (const p of v.people) assert.equal((await call('GET', '/me', p.key)).status, 404);
  const after = await store.list('');
  assert.ok(!after.some((k) => k.includes(g.data.groupId)), 'nothing left with this exchange id');
  assert.ok(after.length < before);
});

await test('api: one visitor can start 5 exchanges an hour, then gets a clear message', async () => {
  const ctx = { ip: '192.0.2.50', deploy: { context: 'production' } };
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/groups', null, { name: 'G' + i, organizerName: 'X' }, ctx)).status, 200);
  const sixth = await call('POST', '/groups', null, { name: 'G6', organizerName: 'X' }, ctx);
  assert.equal(sixth.status, 429);
  assert.match(sixth.data.error, /lot of exchanges/);
  const other = await call('POST', '/groups', null, { name: 'Other', organizerName: 'Y' }, { ip: '192.0.2.51', deploy: { context: 'production' } });
  assert.equal(other.status, 200, 'a different visitor is not affected');
  const keys = await blobStore('secret-santa').list('rate/');
  assert.ok(keys.every((k) => !k.includes('192.0.2')), 'addresses are never stored as-is');
});

await test('previews use separate test data from the live site', async () => {
  const preview = { ip: '198.51.100.9', deploy: { context: 'deploy-preview' } };
  const g = await call('POST', '/groups', null, { name: 'Preview test', organizerName: 'Q' }, preview);
  assert.equal((await call('GET', '/admin', g.data.adminKey, null, preview)).status, 200);
  assert.equal((await call('GET', '/admin', g.data.adminKey)).status, 404, 'the live site never sees preview data');
  assert.equal((await call('GET', '/admin', admin, null, preview)).status, 404, 'previews never see live data');
});

// ---------- wish lists, sharing and claims ----------
const deviceA = 'DeviceTokenAAAAAAAAAAAA';
const deviceB = 'DeviceTokenBBBBBBBBBBBB';

await test('lists: a standalone list can be made, edited and shared; claims stay hidden from its owner', async () => {
  const made = await call('POST', '/lists', null, { ownerName: 'Grandma' }, { ip: '198.51.100.30', deploy: { context: 'production' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const { ownerKey, shareKey } = made.data;
  const saved = await call('PUT', '/list/wish', ownerKey, { wish: { items: [{ id: 'quilt', title: 'Quilting fabric' }, { id: 'tea', title: 'Earl grey' }], likes: ['crafts'] } });
  assert.equal(saved.data.wish.items.length, 2);
  const view = await call('GET', '/shared', shareKey, null, LIVE, deviceA);
  assert.equal(view.data.ownerName, 'Grandma');
  assert.deepEqual(view.data.claims, {});
  const claimed = await call('POST', '/shared/claim', shareKey, { itemId: 'quilt' }, LIVE, deviceA);
  assert.deepEqual(claimed.data.claims, { quilt: { mine: true } });
  const other = await call('GET', '/shared', shareKey, null, LIVE, deviceB);
  assert.deepEqual(other.data.claims, { quilt: { mine: false } }, 'others see "Claimed", not who');
  assert.equal((await call('POST', '/shared/claim', shareKey, { itemId: 'quilt' }, LIVE, deviceB)).status, 409);
  assert.equal((await call('POST', '/shared/claim', shareKey, { itemId: 'quilt', claim: false }, LIVE, deviceB)).status, 403);
  const owner = await call('GET', '/list', ownerKey);
  assert.ok(!JSON.stringify(owner.data).includes('claim'), 'owner view has no claims at all');
  assert.equal((await call('POST', '/shared/claim', shareKey, { itemId: 'quilt', claim: false }, LIVE, deviceA)).status, 200);
  assert.deepEqual((await call('GET', '/shared', shareKey, null, LIVE, deviceB)).data.claims, {});
  assert.equal((await call('GET', '/list', shareKey)).status, 404, 'a share link is not an edit link');
  assert.equal((await call('PUT', '/list/wish', shareKey, { wish: {} })).status, 404);
  const gone = await call('DELETE', '/list', ownerKey);
  assert.equal(gone.data.deleted, true);
  assert.equal((await call('GET', '/shared', shareKey, null, LIVE, deviceA)).status, 404);
});

await test('lists: idle standalone lists are deleted after a year', async () => {
  const made = await call('POST', '/lists', null, { ownerName: 'Idle' }, { ip: '198.51.100.31', deploy: { context: 'production' } });
  await cleanupExpired(blobStore('secret-santa'), new Date(Date.now() + 366 * 86400000));
  assert.equal((await call('GET', '/list', made.data.ownerKey)).status, 404);
});

let fam, famPeople;
await test('exchange: a Santa can claim from their person’s list; the person never sees it', async () => {
  const ctx = { ip: '198.51.100.40', deploy: { context: 'production' } };
  fam = (await call('POST', '/groups', null, { name: 'Sibs', organizerName: 'Bee', date: '2099-12-11' }, ctx)).data;
  let v;
  for (const name of ['Cal', 'Dee', 'Eli']) v = (await call('POST', '/admin/people', fam.adminKey, { name, phone: '' })).data;
  famPeople = v.people;
  for (const p of famPeople) await call('PUT', '/me/wish', p.key, { wish: { items: [{ id: 'a' + p.id.slice(0, 5), title: p.name + ' idea one' }, { id: 'b' + p.id.slice(0, 5), title: p.name + ' idea two' }] } });
  await call('POST', '/admin/draw', fam.adminKey);
  const santa = famPeople[0];
  const meS = (await call('GET', '/me', santa.key)).data;
  assert.equal(meS.everyone, null, 'lists are not open before the exchange');
  assert.equal(meS.group.listsOpen, false);
  const giftee = famPeople.find((p) => p.name === meS.giftee.name);
  const itemId = meS.giftee.wish.items[0].id;
  const r = await call('POST', '/me/claim', santa.key, { listOf: meS.giftee.id, itemId });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.claims, { [itemId]: { mine: true } });
  const meG = (await call('GET', '/me', giftee.key)).data;
  assert.ok(!JSON.stringify(meG).includes(itemId + '":{"mine'), 'the person never gets claims on their own list');
  assert.ok(!('claims' in meG.wish));
  const other = famPeople.find((p) => p !== santa && p !== giftee);
  assert.equal((await call('POST', '/me/claim', other.key, { listOf: giftee.id, itemId })).status, 403, 'not open yet');
  assert.equal((await call('POST', '/me/claim', giftee.key, { listOf: giftee.id, itemId })).status, 400, 'no claiming your own');
});

await test('exchange: lists open to everyone after the exchange; nobody sees claims on their own list', async () => {
  const r = await call('POST', '/admin/open-lists', fam.adminKey);
  assert.equal(r.data.group.listsOpen, true);
  const santaView = (await call('GET', '/me', famPeople[0].key)).data;
  const gifteeName = santaView.giftee.name;
  for (const p of famPeople) {
    const me = (await call('GET', '/me', p.key)).data;
    assert.equal(me.everyone.length, famPeople.length - 1);
    assert.ok(!me.everyone.some((x) => x.name === p.name), 'my own list is not in "everyone"');
    if (p !== famPeople[0]) {
      const theirs = me.everyone.find((x) => x.name === gifteeName);
      if (theirs) assert.equal(Object.keys(theirs.claims).length, 1, 'others see the Santa’s claim as Claimed');
    }
  }
  const other = famPeople.find((p) => p.name !== gifteeName && p !== famPeople[0]);
  const giftee = famPeople.find((p) => p.name === gifteeName);
  const free = santaView.giftee.wish.items[1].id;
  assert.equal((await call('POST', '/me/claim', other.key, { listOf: giftee.id, itemId: free })).status, 200);
});

await test('exchange: a member can share their list outside the group; outsiders claim; the owner still sees nothing', async () => {
  const owner = famPeople[1];
  const s1 = await call('POST', '/me/share', owner.key);
  const s2 = await call('POST', '/me/share', owner.key);
  assert.equal(s1.data.shareKey, s2.data.shareKey, 'one share link per list');
  const view = await call('GET', '/shared', s1.data.shareKey, null, LIVE, deviceA);
  assert.equal(view.data.ownerName, owner.name);
  assert.equal(view.data.groupName, 'Sibs');
  const item = view.data.wish.items[0].id;
  const already = Object.keys(view.data.claims);
  if (!already.includes(item)) assert.equal((await call('POST', '/shared/claim', s1.data.shareKey, { itemId: item }, LIVE, deviceA)).status, 200);
  const me = (await call('GET', '/me', owner.key)).data;
  assert.equal(me.shareKey, s1.data.shareKey);
  assert.ok(!JSON.stringify(me.wish).includes('mine'));
});

await test('exchange: deleting the exchange removes share links and claims', async () => {
  const owner = famPeople[1];
  const shareKey = (await call('POST', '/me/share', owner.key)).data.shareKey;
  await call('DELETE', '/admin', fam.adminKey);
  assert.equal((await call('GET', '/shared', shareKey, null, LIVE, deviceA)).status, 404);
  const left = await blobStore('secret-santa').list('');
  assert.ok(!left.some((k) => k.includes(fam.groupId)));
});

await server.stop();
console.log(`\n${passed} tests passed`);
