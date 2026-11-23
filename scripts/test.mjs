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
const { cleanupExpired, expiryDate } = await import('../lib/core.mjs');
const { blobStore } = await import('../lib/blob-store.mjs');
const LIVE = { ip: '203.0.113.7', deploy: { context: 'production' } };
async function call(method, path, key, body, context = LIVE) {
  const res = await handler(
    new Request('http://localhost/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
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
await test('expiry: 30 days after the exchange day, or 120 days after creation', () => {
  assert.equal(expiryDate({ date: '2026-12-20', createdAt: '2026-11-01T00:00:00.000Z' }), '2027-01-19');
  assert.equal(expiryDate({ date: '', createdAt: '2026-11-01T08:00:00.000Z' }), '2027-03-01');
});

await test('api: the organizer and each person see the delete date', async () => {
  const a = await call('GET', '/admin', admin);
  assert.equal(a.data.group.deleteOn, '2027-01-19');
  const m = await call('GET', '/me', keyOf('Maria'));
  assert.equal(m.data.group.deleteOn, '2027-01-19');
});

await test('cleanup: deletes only exchanges past their delete date', async () => {
  const old = await call('POST', '/groups', null, { name: 'Last year', organizerName: 'Pat', date: '2025-12-20' }, { ip: '198.51.100.1', deploy: { context: 'production' } });
  await call('POST', '/admin/people', old.data.adminKey, { name: 'Lee', phone: '' });
  const r = await cleanupExpired(blobStore('secret-santa'), new Date('2026-11-23T12:00:00Z'));
  assert.equal(r.deleted, 1);
  assert.equal((await call('GET', '/admin', old.data.adminKey)).status, 404);
  assert.equal((await call('GET', '/admin', admin)).status, 200, 'this season’s exchange is kept');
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

await server.stop();
console.log(`\n${passed} tests passed`);
