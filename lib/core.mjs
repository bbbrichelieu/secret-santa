// All of the Secret Santa server logic, written so it runs both on Netlify
// (server) and in the browser preview. It only talks to a tiny key-value
// store: { get(key), set(key, value), del(key), list(prefix) }.
//
// Keys:
//   group/<groupId>            the exchange: details, people, rules, draw
//   admin/<sha256(adminKey)>   -> { groupId }
//   person/<sha256(personKey)> -> { groupId, personId }
//   wish/<groupId>/<personId>  a person's wish list
//   seen/<groupId>/<personId>  when they last visited / opened their letter
//   chat/<groupId>/<personId>  anonymous notes between a person and their Santa
//   rate/<day>/<clientId>      how many exchanges or lists one visitor started that day
//   listmeta/<groupId>/<personId>  the share link for an exchange member's list
//   list/<listId>              a standalone wish list (not part of an exchange)
//   listowner/<sha256(ownerKey)> -> { listId }
//   share/<sha256(shareKey)>   -> { groupId, personId } or { listId }
//   claims/<groupId>/<personId> or claims/l/<listId>   who's getting which idea;
//                              never sent to the list's owner
//
// Keeping data: phone numbers are erased 30 days after the exchange day (120 days
// after creation if no day was set). Everything else is deleted after a year
// with no visits, or sooner when the organizer or list owner deletes it.

import { drawNames, DrawError, cryptoRandom } from './draw.mjs';

const LIMITS = { people: 60, items: 40, messages: 100, createPerHour: 5, createPerDay: 15 };
const PHONES_AFTER_EXCHANGE_DAYS = 30;
const PHONES_WITHOUT_DATE_DAYS = 120;
const KEEP_IDLE_DAYS = 365;
const DAY_MS = 86400000;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- small helpers ----------

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function randomString(len) {
  let out = '';
  while (out.length < len) {
    const bytes = new Uint8Array(len * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b >= 248) continue; // 248 = 62 * 4, keeps every character equally likely
      out += ALNUM[b % 62];
      if (out.length === len) break;
    }
  }
  return out;
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const now = () => new Date().toISOString();

function str(value, max = 120) {
  if (value == null) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

function money(value) {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function isoTime(value) {
  const v = str(value, 40);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) && v <= new Date(Date.now() + 60000).toISOString() ? v : '';
}

function dateOnly(value) {
  const v = str(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}

export function cleanPhone(value, who = 'this person') {
  const raw = str(value, 40);
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  let e164;
  if (raw.startsWith('+')) e164 = '+' + digits;
  else if (digits.length === 10) e164 = '+1' + digits;
  else if (digits.length === 11 && digits.startsWith('1')) e164 = '+' + digits;
  else e164 = '+' + digits;
  const len = e164.length - 1;
  if (len < 8 || len > 15) {
    throw new ApiError(400, `Check the phone number for ${who}. Use a 10-digit number like (714) 555-0123.`);
  }
  return e164;
}

export function cleanLink(value) {
  let v = str(value, 800);
  if (!v) return '';
  if (!/^https?:\/\//i.test(v)) {
    if (/\s/.test(v) || !/\.[a-z]{2,}/i.test(v)) return '';
    v = 'https://' + v;
  }
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function pickFields(obj, keys, max) {
  const out = {};
  for (const k of keys) out[k] = str(obj?.[k], max);
  return out;
}

const SIZE_KEYS = ['top', 'bottom', 'shoe', 'other'];
const FAVORITE_KEYS = ['color', 'treat', 'drink', 'spot'];

export function cleanWish(input = {}) {
  const items = (Array.isArray(input.items) ? input.items : [])
    .slice(0, LIMITS.items)
    .map((it) => ({
      id: str(it?.id, 16).replace(/[^A-Za-z0-9]/g, '') || randomString(8),
      title: str(it?.title, 140),
      link: cleanLink(it?.link),
      price: money(it?.price),
      note: str(it?.note, 300),
      addedAt: isoTime(it?.addedAt) || now(),
    }))
    .filter((it) => it.title);
  const likes = [...new Set((Array.isArray(input.likes) ? input.likes : []).map((x) => str(x, 40)).filter(Boolean))].slice(0, 30);
  return {
    items,
    likes,
    sizes: pickFields(input.sizes, SIZE_KEYS, 40),
    favorites: pickFields(input.favorites, FAVORITE_KEYS, 80),
    avoid: str(input.avoid, 500),
    note: str(input.note, 600),
    updatedAt: now(),
  };
}

function emptyWish() {
  return { items: [], likes: [], sizes: pickFields({}, SIZE_KEYS, 1), favorites: pickFields({}, FAVORITE_KEYS, 1), avoid: '', note: '', updatedAt: null };
}

function wishSize(w) {
  if (!w) return 0;
  const extras =
    (w.likes?.length ? 1 : 0) +
    (w.avoid ? 1 : 0) +
    (w.note ? 1 : 0) +
    (Object.values(w.sizes || {}).some(Boolean) ? 1 : 0) +
    (Object.values(w.favorites || {}).some(Boolean) ? 1 : 0);
  return { items: w.items?.length || 0, extras };
}

// ---------- group helpers ----------

const addDays = (iso, days) => new Date(new Date(iso).getTime() + days * DAY_MS).toISOString();

/** The day (YYYY-MM-DD) the exchange's phone numbers get erased. */
export function phoneEraseDate(g) {
  if (g.date) return addDays(g.date + 'T12:00:00Z', PHONES_AFTER_EXCHANGE_DAYS).slice(0, 10);
  return addDays(g.createdAt || now(), PHONES_WITHOUT_DATE_DAYS).slice(0, 10);
}

/** When everyone's lists open to the whole group: the organizer's tap, or the
 *  morning after the exchange day (12:00 UTC, early morning in the US). */
export function listsOpenAt(g) {
  if (g.listsOpenedAt) return g.listsOpenedAt;
  if (g.date) return addDays(g.date + 'T12:00:00Z', 1);
  return null;
}
const listsOpen = (g) => {
  const at = listsOpenAt(g);
  return !!at && at <= now();
};

/** The latest sign of life in an exchange: created, drawn, or anyone visiting. */
async function lastActivity(store, g) {
  let latest = [g.createdAt, g.drawnAt, g.listsOpenedAt].filter(Boolean).sort().pop() || '';
  for (const key of await store.list(`seen/${g.id}/`)) {
    const seen = await store.get(key);
    if (seen?.lastVisitAt > latest) latest = seen.lastVisitAt;
  }
  return latest;
}

// ---------- claims ("I'm getting this") ----------
// Claims live apart from the list, and no route that serves a list to its
// owner ever reads them.

async function claimerId(secret) {
  return (await sha256('claimer:' + secret)).slice(0, 32);
}

function claimsFor(doc, wish, me) {
  const out = {};
  const ids = new Set((wish?.items || []).map((it) => it.id));
  for (const [itemId, c] of Object.entries(doc?.items || {})) {
    if (ids.has(itemId)) out[itemId] = { mine: !!me && c.by === me };
  }
  return out;
}

async function setClaim(store, claimsKey, wish, itemId, me, claim, via) {
  const id = str(itemId, 16);
  if (!(wish?.items || []).some((it) => it.id === id)) throw new ApiError(404, 'That idea isn’t on the list anymore.');
  const doc = (await store.get(claimsKey)) || { items: {} };
  const current = doc.items[id];
  if (claim) {
    if (current && current.by !== me) throw new ApiError(409, 'Someone else already claimed that one.');
    doc.items[id] = { by: me, at: now(), via };
  } else {
    if (current && current.by !== me) throw new ApiError(403, 'Only the person who claimed it can undo that.');
    delete doc.items[id];
  }
  await store.set(claimsKey, doc);
  return claimsFor(doc, wish, me);
}

async function deleteShareIndex(store, metaKey) {
  const meta = await store.get(metaKey);
  if (meta?.shareKey) await store.del(`share/${await sha256(meta.shareKey)}`);
}

/** Erase an exchange: its details, every link, wish list, note and visit record. */
export async function deleteGroup(store, g) {
  const keys = [`group/${g.id}`];
  for (const p of g.people) keys.push(`person/${await sha256(p.key)}`);
  if (g.adminHash) keys.push(`admin/${g.adminHash}`);
  else {
    // Exchanges made before adminHash was saved: find the organizer key by scanning.
    for (const k of await store.list('admin/')) {
      const ref = await store.get(k);
      if (ref?.groupId === g.id) keys.push(k);
    }
  }
  for (const metaKey of await store.list(`listmeta/${g.id}/`)) await deleteShareIndex(store, metaKey);
  for (const prefix of [`wish/${g.id}/`, `seen/${g.id}/`, `chat/${g.id}/`, `claims/${g.id}/`, `listmeta/${g.id}/`]) keys.push(...(await store.list(prefix)));
  await Promise.all(keys.map((k) => store.del(k)));
  return keys.length;
}

/** Erase a standalone list with its links and claims. */
async function deleteList(store, list) {
  await Promise.all([
    store.del(`list/${list.id}`),
    store.del(`listowner/${list.ownerHash}`),
    store.del(`share/${await sha256(list.shareKey)}`),
    store.del(`claims/l/${list.id}`),
  ]);
}

/** Run once a day: erase old phone numbers, delete idle exchanges and lists,
 *  and drop old visitor counts. */
export async function cleanupExpired(store, today = new Date()) {
  const day = today.toISOString().slice(0, 10);
  const idleCutoff = new Date(today.getTime() - KEEP_IDLE_DAYS * DAY_MS).toISOString();
  let deleted = 0;
  let phonesErased = 0;
  for (const key of await store.list('group/')) {
    const g = await store.get(key);
    if (!g) continue;
    if ((await lastActivity(store, g)) < idleCutoff) {
      await deleteGroup(store, g);
      deleted++;
      continue;
    }
    if (phoneEraseDate(g) <= day && (g.organizerPhone || g.people.some((p) => p.phone))) {
      g.organizerPhone = '';
      for (const p of g.people) p.phone = '';
      g.phonesErasedAt = now();
      await store.set(key, g);
      phonesErased++;
    }
  }
  let lists = 0;
  for (const key of await store.list('list/')) {
    const list = await store.get(key);
    if (list && (list.lastVisitAt || list.createdAt) < idleCutoff) {
      await deleteList(store, list);
      lists++;
    }
  }
  let rates = 0;
  for (const key of await store.list('rate/')) {
    if (key.split('/')[1] < day) {
      await store.del(key);
      rates++;
    }
  }
  return { deleted, phonesErased, lists, rates };
}

function cleanDetails(input, existing = {}) {
  const pick = (k, fn) => (input[k] !== undefined ? fn(input[k]) : existing[k]);
  const details = {
    name: pick('name', (v) => str(v, 80)),
    budget: pick('budget', money),
    date: pick('date', dateOnly),
    place: pick('place', (v) => str(v, 120)),
    theme: pick('theme', (v) => str(v, 80)),
    notes: pick('notes', (v) => str(v, 500)),
  };
  if (!details.name) throw new ApiError(400, 'Give the exchange a name, like "Family Christmas".');
  return details;
}

function publicGroup(g) {
  return {
    name: g.name,
    budget: g.budget,
    date: g.date,
    place: g.place,
    theme: g.theme,
    notes: g.notes,
    organizerName: g.organizerName,
    drawnAt: g.drawnAt || null,
    peopleCount: g.people.length,
    listsOpen: listsOpen(g),
    listsOpenOn: listsOpenAt(g),
  };
}

function newPerson(name, phone, isOrganizer = false) {
  const cleanName = str(name, 40);
  if (!cleanName) throw new ApiError(400, 'Add a name for this person.');
  return {
    id: randomString(10),
    key: randomString(22),
    name: cleanName,
    phone: cleanPhone(phone, cleanName),
    isOrganizer,
    addedAt: now(),
    invitedAt: null,
    letterSentAt: null,
    remindedAt: null,
  };
}

async function clearDraw(store, g) {
  const chats = await store.list(`chat/${g.id}/`);
  await Promise.all(chats.map((k) => store.del(k)));
  for (const key of await store.list(`claims/${g.id}/`)) {
    const doc = await store.get(key);
    if (!doc) continue;
    for (const [id, c] of Object.entries(doc.items)) if (c.via === 'santa') delete doc.items[id];
    await store.set(key, doc);
  }
  g.assignments = null;
  g.drawnAt = null;
}

// ---------- views ----------

async function adminView(store, g, extra = {}) {
  const people = await Promise.all(
    g.people.map(async (p) => {
      const [wish, seen] = await Promise.all([store.get(`wish/${g.id}/${p.id}`), store.get(`seen/${g.id}/${p.id}`)]);
      const size = wishSize(wish);
      return {
        id: p.id,
        key: p.key,
        name: p.name,
        phone: p.phone,
        isOrganizer: !!p.isOrganizer,
        invitedAt: p.invitedAt,
        letterSentAt: p.letterSentAt,
        remindedAt: p.remindedAt,
        listsTextAt: p.listsTextAt || null,
        wishItems: size ? size.items : 0,
        wishExtras: size ? size.extras : 0,
        lastVisitAt: seen?.lastVisitAt || null,
        openedAt: seen?.openedAt || null,
      };
    })
  );
  return {
    group: { id: g.id, ...publicGroup(g), organizerPhone: g.organizerPhone || '', phonesEraseOn: phoneEraseDate(g), phonesErasedAt: g.phonesErasedAt || null },
    people,
    rules: g.rules,
    ...extra,
  };
}

// ---------- auth ----------

async function loadAdmin(store, key) {
  if (!key) throw new ApiError(401, 'This organizer link is missing its key.');
  const ref = await store.get(`admin/${await sha256(key)}`);
  const g = ref && (await store.get(`group/${ref.groupId}`));
  if (!g) throw new ApiError(404, "This organizer link doesn't match any exchange. Check that you copied the whole link. Exchanges are also deleted when the organizer deletes them, and automatically about a month after the exchange day.");
  return g;
}

async function loadPerson(store, key) {
  if (!key) throw new ApiError(401, 'This link is missing its key.');
  const ref = await store.get(`person/${await sha256(key)}`);
  const g = ref && (await store.get(`group/${ref.groupId}`));
  const me = g?.people.find((p) => p.id === ref.personId);
  if (!g || !me) throw new ApiError(404, "This link doesn't work anymore. The exchange may be over and deleted, or your organizer can text you a fresh link.");
  return { g, me };
}

// ---------- routes ----------

async function checkCreateLimit(store, clientId) {
  if (!clientId) return;
  const day = now().slice(0, 10);
  const key = `rate/${day}/${clientId}`;
  const rec = (await store.get(key)) || { times: [] };
  const hourAgo = new Date(Date.now() - 3600000).toISOString();
  if (rec.times.filter((t) => t > hourAgo).length >= LIMITS.createPerHour || rec.times.length >= LIMITS.createPerDay) {
    throw new ApiError(429, "You've started a lot of exchanges and lists today. Try again later, or keep using one you already made.");
  }
  rec.times.push(now());
  await store.set(key, rec);
}

async function createGroup(store, body, clientId) {
  const details = cleanDetails(body || {});
  const organizerName = str(body?.organizerName, 40);
  if (!organizerName) throw new ApiError(400, 'Add your name so everyone knows who is organizing.');
  const organizerPhone = cleanPhone(body?.organizerPhone, 'you');
  await checkCreateLimit(store, clientId);
  const adminKey = randomString(24);
  const adminHash = await sha256(adminKey);
  const g = {
    id: randomString(12),
    ...details,
    organizerName,
    organizerPhone,
    adminHash,
    createdAt: now(),
    people: [],
    rules: [],
    assignments: null,
    drawnAt: null,
  };
  let organizerKey = null;
  if (body?.organizerPlays !== false) {
    const me = newPerson(organizerName, organizerPhone, true);
    g.people.push(me);
    organizerKey = me.key;
    await store.set(`person/${await sha256(me.key)}`, { groupId: g.id, personId: me.id });
  }
  await store.set(`group/${g.id}`, g);
  await store.set(`admin/${adminHash}`, { groupId: g.id });
  return { adminKey, organizerKey, groupId: g.id };
}

async function adminRoute(store, method, parts, key, body) {
  const g = await loadAdmin(store, key);
  const save = () => store.set(`group/${g.id}`, g);
  const [section, id] = parts;
  body = body || {};

  if (method === 'GET' && !section) return adminView(store, g);

  if (method === 'DELETE' && !section) {
    await deleteGroup(store, g);
    return { deleted: true };
  }

  if (section === 'open-lists' && method === 'POST') {
    if (!listsOpen(g)) g.listsOpenedAt = now();
    await save();
    return adminView(store, g);
  }

  if (section === 'group' && method === 'PATCH') {
    Object.assign(g, cleanDetails(body, g));
    if (body.organizerName !== undefined) g.organizerName = str(body.organizerName, 40) || g.organizerName;
    if (body.organizerPhone !== undefined) g.organizerPhone = cleanPhone(body.organizerPhone, 'you');
    await save();
    return adminView(store, g);
  }

  if (section === 'people' && method === 'POST' && !id) {
    if (g.people.length >= LIMITS.people) throw new ApiError(400, `An exchange can have up to ${LIMITS.people} people.`);
    const person = newPerson(body.name, body.phone, false);
    const dupe = g.people.find((p) => p.name.toLowerCase() === person.name.toLowerCase());
    if (dupe) throw new ApiError(400, `${person.name} is already on the list. Add a last initial to tell them apart.`);
    const wasDrawn = !!g.drawnAt;
    if (wasDrawn) await clearDraw(store, g);
    g.people.push(person);
    await store.set(`person/${await sha256(person.key)}`, { groupId: g.id, personId: person.id });
    await save();
    return adminView(store, g, { drawReset: wasDrawn });
  }

  if (section === 'people' && id) {
    const person = g.people.find((p) => p.id === id);
    if (!person) throw new ApiError(404, 'That person is no longer on the list.');
    if (method === 'PATCH') {
      if (body.name !== undefined) {
        const name = str(body.name, 40);
        if (!name) throw new ApiError(400, 'Add a name for this person.');
        person.name = name;
      }
      if (body.phone !== undefined) person.phone = cleanPhone(body.phone, person.name);
      await save();
      return adminView(store, g);
    }
    if (method === 'DELETE') {
      const wasDrawn = !!g.drawnAt;
      if (wasDrawn) await clearDraw(store, g);
      g.people = g.people.filter((p) => p.id !== id);
      g.rules = g.rules.filter(([a, b]) => a !== id && b !== id);
      await deleteShareIndex(store, `listmeta/${g.id}/${id}`);
      await Promise.all([
        store.del(`person/${await sha256(person.key)}`),
        store.del(`wish/${g.id}/${id}`),
        store.del(`seen/${g.id}/${id}`),
        store.del(`chat/${g.id}/${id}`),
        store.del(`claims/${g.id}/${id}`),
        store.del(`listmeta/${g.id}/${id}`),
      ]);
      await save();
      return adminView(store, g, { drawReset: wasDrawn });
    }
  }

  if (section === 'rules' && method === 'PUT') {
    const ids = new Set(g.people.map((p) => p.id));
    const seen = new Set();
    const rules = [];
    for (const pair of Array.isArray(body.rules) ? body.rules : []) {
      const [a, b] = Array.isArray(pair) ? pair.map((x) => str(x, 16)) : [];
      if (!ids.has(a) || !ids.has(b) || a === b) continue;
      const sig = [a, b].sort().join('|');
      if (seen.has(sig)) continue;
      seen.add(sig);
      rules.push([a, b]);
    }
    const wasDrawn = !!g.drawnAt;
    if (wasDrawn) await clearDraw(store, g);
    g.rules = rules;
    await save();
    return adminView(store, g, { drawReset: wasDrawn });
  }

  if (section === 'draw' && method === 'POST') {
    let assignments;
    try {
      assignments = drawNames(g.people.map((p) => p.id), g.rules, cryptoRandom);
    } catch (err) {
      if (err instanceof DrawError) throw new ApiError(400, err.message);
      throw err;
    }
    await clearDraw(store, g);
    g.assignments = assignments;
    g.drawnAt = now();
    await save();
    return adminView(store, g);
  }

  if (section === 'draw' && method === 'DELETE') {
    await clearDraw(store, g);
    await save();
    return adminView(store, g);
  }

  if (section === 'mark' && method === 'POST') {
    const field = { invite: 'invitedAt', letter: 'letterSentAt', reminder: 'remindedAt', lists: 'listsTextAt' }[body.kind];
    const person = g.people.find((p) => p.id === body.personId);
    if (!field || !person) throw new ApiError(400, "Couldn't record that text.");
    person[field] = now();
    await save();
    return adminView(store, g);
  }

  throw new ApiError(404, 'Not found.');
}

async function personRoute(store, method, parts, key, body) {
  const { g, me } = await loadPerson(store, key);
  const [section] = parts;
  body = body || {};
  const seenKey = `seen/${g.id}/${me.id}`;
  const gifteeId = g.assignments?.[me.id] || null;
  const santaId = g.assignments ? Object.keys(g.assignments).find((k) => g.assignments[k] === me.id) : null;

  const myClaimer = await claimerId('member:' + g.id + ':' + me.id);
  const open = listsOpen(g);

  if (method === 'GET' && !section) {
    const seen = (await store.get(seenKey)) || {};
    seen.lastVisitAt = now();
    await store.set(seenKey, seen);
    const giftee = gifteeId ? g.people.find((p) => p.id === gifteeId) : null;
    const [myWish, gifteeWish, gifteeClaims, askThread, santaThread, meta] = await Promise.all([
      store.get(`wish/${g.id}/${me.id}`),
      giftee ? store.get(`wish/${g.id}/${giftee.id}`) : null,
      giftee ? store.get(`claims/${g.id}/${giftee.id}`) : null,
      giftee ? store.get(`chat/${g.id}/${giftee.id}`) : null,
      santaId ? store.get(`chat/${g.id}/${me.id}`) : null,
      store.get(`listmeta/${g.id}/${me.id}`),
    ]);
    // After the exchange, everyone else's list (never my own claims).
    const everyone = open
      ? await Promise.all(
          g.people
            .filter((p) => p.id !== me.id)
            .map(async (p) => {
              const [w, c] = await Promise.all([store.get(`wish/${g.id}/${p.id}`), store.get(`claims/${g.id}/${p.id}`)]);
              const wish = w || emptyWish();
              return { id: p.id, name: p.name, wish, claims: claimsFor(c, wish, myClaimer) };
            })
        )
      : null;
    const gw = gifteeWish || emptyWish();
    return {
      group: publicGroup(g),
      me: { name: me.name, isOrganizer: !!me.isOrganizer },
      wish: myWish || emptyWish(),
      shareKey: meta?.shareKey || null,
      letterOpened: !!(g.drawnAt && seen.openedAt && seen.openedAt >= g.drawnAt),
      giftee: giftee ? { id: giftee.id, name: giftee.name, wish: gw, claims: claimsFor(gifteeClaims, gw, myClaimer) } : null,
      everyone,
      // Notes I (as Santa) traded with my giftee, and notes my Santa traded with me.
      withGiftee: askThread?.messages || [],
      withSanta: santaThread?.messages || [],
    };
  }

  if (section === 'claim' && method === 'POST') {
    const ownerId = str(body.listOf, 16);
    const isGiftee = ownerId && ownerId === gifteeId;
    if (ownerId === me.id) throw new ApiError(400, 'You can’t claim ideas on your own list.');
    if (!isGiftee && !(open && g.people.some((p) => p.id === ownerId))) {
      throw new ApiError(403, open ? 'That list isn’t part of this exchange.' : 'Everyone’s lists aren’t open yet.');
    }
    const wish = await store.get(`wish/${g.id}/${ownerId}`);
    const claims = await setClaim(store, `claims/${g.id}/${ownerId}`, wish, body.itemId, myClaimer, body.claim !== false, isGiftee && !open ? 'santa' : 'group');
    return { claims };
  }

  if (section === 'share' && method === 'POST') {
    const metaKey = `listmeta/${g.id}/${me.id}`;
    let meta = await store.get(metaKey);
    if (!meta?.shareKey) {
      meta = { shareKey: randomString(22), createdAt: now() };
      await store.set(`share/${await sha256(meta.shareKey)}`, { groupId: g.id, personId: me.id });
      await store.set(metaKey, meta);
    }
    return { shareKey: meta.shareKey };
  }

  if (section === 'wish' && method === 'PUT') {
    const wish = cleanWish(body.wish);
    await store.set(`wish/${g.id}/${me.id}`, wish);
    return { wish };
  }

  if (section === 'opened' && method === 'POST') {
    if (!g.drawnAt) return { ok: true };
    const seen = (await store.get(seenKey)) || {};
    if (!seen.openedAt || seen.openedAt < g.drawnAt) seen.openedAt = now();
    await store.set(seenKey, seen);
    return { ok: true };
  }

  if (section === 'message' && method === 'POST') {
    const text = str(body.text, 500);
    if (!text) throw new ApiError(400, 'Write a note first.');
    let threadOwner, by;
    if (body.to === 'giftee') {
      if (!gifteeId) throw new ApiError(400, "Names haven't been drawn yet.");
      threadOwner = gifteeId;
      by = 'santa';
    } else if (body.to === 'santa') {
      if (!santaId) throw new ApiError(400, "Names haven't been drawn yet.");
      threadOwner = me.id;
      by = 'giftee';
    } else {
      throw new ApiError(400, 'Choose who the note is for.');
    }
    const chatKey = `chat/${g.id}/${threadOwner}`;
    const thread = (await store.get(chatKey)) || { messages: [] };
    if (thread.messages.length >= LIMITS.messages) throw new ApiError(400, 'This conversation is full.');
    thread.messages.push({ by, text, at: now() });
    await store.set(chatKey, thread);
    return { messages: thread.messages };
  }

  throw new ApiError(404, 'Not found.');
}

// ---------- standalone wish lists ----------

async function createList(store, body, clientId) {
  const ownerName = str(body?.ownerName, 40);
  if (!ownerName) throw new ApiError(400, 'Add your name so people know whose list it is.');
  await checkCreateLimit(store, clientId);
  const ownerKey = randomString(24);
  const list = {
    id: randomString(12),
    ownerName,
    ownerHash: await sha256(ownerKey),
    shareKey: randomString(22),
    wish: emptyWish(),
    createdAt: now(),
    lastVisitAt: now(),
  };
  await store.set(`list/${list.id}`, list);
  await store.set(`listowner/${list.ownerHash}`, { listId: list.id });
  await store.set(`share/${await sha256(list.shareKey)}`, { listId: list.id });
  return { ownerKey, shareKey: list.shareKey };
}

/** Note a visit, at most once a day, so busy lists don't write constantly. */
async function touchList(store, list) {
  if ((list.lastVisitAt || '').slice(0, 10) !== now().slice(0, 10)) {
    list.lastVisitAt = now();
    await store.set(`list/${list.id}`, list);
  }
}

async function listRoute(store, method, parts, key, body) {
  if (!key) throw new ApiError(401, 'This link is missing its key.');
  const ref = await store.get(`listowner/${await sha256(key)}`);
  const list = ref && (await store.get(`list/${ref.listId}`));
  if (!list) throw new ApiError(404, "This list link doesn't work anymore. Lists are deleted after a year with no visits, or when their owner deletes them.");
  const [section] = parts;
  body = body || {};
  // Owner views never include claims.
  const ownerView = () => ({ list: { ownerName: list.ownerName, createdAt: list.createdAt }, wish: list.wish, shareKey: list.shareKey });

  if (method === 'GET' && !section) {
    await touchList(store, list);
    return ownerView();
  }
  if (method === 'PUT' && section === 'wish') {
    list.wish = cleanWish(body.wish);
    list.lastVisitAt = now();
    await store.set(`list/${list.id}`, list);
    return ownerView();
  }
  if (method === 'PATCH' && !section) {
    const name = str(body.ownerName, 40);
    if (!name) throw new ApiError(400, 'Add your name so people know whose list it is.');
    list.ownerName = name;
    await store.set(`list/${list.id}`, list);
    return ownerView();
  }
  if (method === 'DELETE' && !section) {
    await deleteList(store, list);
    return { deleted: true };
  }
  throw new ApiError(404, 'Not found.');
}

/** Someone opened a share link: the list plus what's been claimed. */
async function sharedRoute(store, method, parts, key, body, claimer) {
  if (!key) throw new ApiError(401, 'This link is missing its key.');
  const ref = await store.get(`share/${await sha256(key)}`);
  if (!ref) throw new ApiError(404, "This list link doesn't work anymore. Ask for a fresh one.");
  const [section] = parts;
  body = body || {};
  const token = str(claimer, 40).replace(/[^A-Za-z0-9]/g, '');
  const me = token.length >= 16 ? await claimerId('device:' + token) : null;

  let view, claimsKey, wish;
  if (ref.listId) {
    const list = await store.get(`list/${ref.listId}`);
    if (!list) throw new ApiError(404, "This list link doesn't work anymore. Ask for a fresh one.");
    await touchList(store, list);
    wish = list.wish;
    claimsKey = `claims/l/${list.id}`;
    view = { ownerName: list.ownerName };
  } else {
    const g = await store.get(`group/${ref.groupId}`);
    const person = g?.people.find((p) => p.id === ref.personId);
    if (!person) throw new ApiError(404, "This list link doesn't work anymore. Ask for a fresh one.");
    wish = (await store.get(`wish/${g.id}/${person.id}`)) || emptyWish();
    claimsKey = `claims/${g.id}/${person.id}`;
    view = { ownerName: person.name, groupName: g.name, budget: g.budget };
  }

  if (method === 'GET' && !section) {
    return { ...view, wish, claims: claimsFor(await store.get(claimsKey), wish, me) };
  }
  if (method === 'POST' && section === 'claim') {
    if (!me) throw new ApiError(400, 'This browser can’t claim ideas. Try opening the link in Safari or Chrome.');
    return { claims: await setClaim(store, claimsKey, wish, body.itemId, me, body.claim !== false, 'share') };
  }
  throw new ApiError(404, 'Not found.');
}

/**
 * @param {{method:string, path:string, token?:string, body?:any}} req
 * @param {{get:Function,set:Function,del:Function,list:Function}} store
 * @returns {Promise<{status:number, data:any}>}
 */
export async function handleApi({ method, path, token, body, clientIp, claimer }, store) {
  try {
    // Visitors are counted by a fingerprint of their address, never the address itself.
    const clientId = clientIp ? (await sha256('visitor:' + clientIp)).slice(0, 32) : null;
    const parts = path.split('/').filter(Boolean);
    const [root, ...rest] = parts;
    let data;
    if (root === 'groups' && method === 'POST' && rest.length === 0) data = await createGroup(store, body, clientId);
    else if (root === 'admin') data = await adminRoute(store, method, rest, token, body);
    else if (root === 'me') data = await personRoute(store, method, rest, token, body);
    else if (root === 'lists' && method === 'POST' && rest.length === 0) data = await createList(store, body, clientId);
    else if (root === 'list') data = await listRoute(store, method, rest, token, body);
    else if (root === 'shared') data = await sharedRoute(store, method, rest, token, body, claimer);
    else throw new ApiError(404, 'Not found.');
    return { status: 200, data };
  } catch (err) {
    if (err instanceof ApiError) return { status: err.status, data: { error: err.message } };
    console.error(err);
    return { status: 500, data: { error: 'Something went wrong on our end. Try again in a moment.' } };
  }
}
