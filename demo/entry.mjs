// Preview build: runs the real server logic inside the page with a pretend
// family, so the whole site can be tried on a phone before it's deployed.
import { handleApi } from '../lib/core.mjs';

window.__SANTA_DEMO__ = true;
window.__SANTA_ORIGIN__ = 'https://your-secret-santa.netlify.app';

const mem = new Map();
const store = {
  get: async (k) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
  set: async (k, v) => void mem.set(k, structuredClone(v)),
  del: async (k) => void mem.delete(k),
  list: async (prefix) => [...mem.keys()].filter((k) => k.startsWith(prefix)),
};
window.__SANTA_LOCAL_API__ = (req) => handleApi(req, store);
const call = async (method, path, token, body) => {
  const r = await handleApi({ method, path, token, body }, store);
  if (r.status >= 400) throw new Error(r.data.error);
  return r.data;
};

const WISHES = {
  Blaise: {
    items: [
      { title: 'Flannel shirt', price: 28, note: 'Size L, green or red plaid' },
      { title: 'Board game: Wingspan', link: 'https://www.target.com', price: 30 },
    ],
    likes: ['games', 'movies', 'coffee'],
    sizes: { top: 'L', shoe: '10.5' },
    favorites: { treat: 'Peppermint bark', drink: 'Cold brew' },
  },
  Maria: {
    items: [
      { title: 'Linen apron', link: 'https://www.etsy.com', price: 26, note: 'Sage or rust' },
      { title: 'Cookbook: Salt Fat Acid Heat', price: 22 },
    ],
    likes: ['kitchen', 'plants', 'home'],
    sizes: { top: 'S' },
    favorites: { color: 'Sage green', spot: 'Trader Joe’s' },
    avoid: 'No candles, please. I have plenty!',
  },
  Alex: {
    items: [
      { title: 'Wool hiking socks', link: 'https://www.rei.com', price: 22, note: 'Size L, any color but yellow' },
      { title: 'Pour-over coffee kettle', price: 34, note: 'Gooseneck, stovetop is fine' },
      { title: 'Espresso tasting class', price: 65 },
    ],
    likes: ['coffee', 'cozy', 'games', 'outdoors'],
    sizes: { top: 'L', shoe: '10' },
    favorites: { drink: 'Cortado', color: 'Navy' },
  },
  Jordan: {
    items: [{ title: 'Watercolor travel set', price: 24, note: 'Winsor & Newton Cotman' }],
    likes: ['art', 'music', 'stationery'],
    note: 'I’ve been wanting to get into watercolor this winter.',
  },
  Priya: {
    items: [
      { title: 'Fuzzy reading socks', price: 12 },
      { title: 'Puzzle: 1000 pieces, something with mountains', price: 20 },
    ],
    likes: ['books', 'games', 'treats', 'selfcare'],
    favorites: { treat: 'Dark chocolate sea salt', drink: 'Chai' },
  },
};

async function seed() {
  const g = await call('POST', '/groups', null, {
    name: 'Family Christmas',
    organizerName: 'Blaise',
    organizerPhone: '714-555-0100',
    budget: 30,
    date: '2026-12-20',
    place: 'Grandma’s house',
    theme: 'Cozy',
  });
  let view;
  for (const [name, phone] of [['Maria', '714-555-0101'], ['Alex', '714-555-0102'], ['Jordan', '714-555-0103'], ['Priya', '']]) {
    view = await call('POST', '/admin/people', g.adminKey, { name, phone });
  }
  const id = (n) => view.people.find((p) => p.name === n).id;
  const key = (n) => view.people.find((p) => p.name === n).key;
  await call('PUT', '/admin/rules', g.adminKey, { rules: [[id('Maria'), id('Alex')]] });
  for (const p of view.people) await call('PUT', '/me/wish', p.key, { wish: WISHES[p.name] });
  await call('POST', '/admin/draw', g.adminKey);
  await call('POST', '/admin/mark', g.adminKey, { personId: id('Jordan'), kind: 'letter' });
  await call('POST', '/admin/mark', g.adminKey, { personId: id('Alex'), kind: 'letter' });
  // Whoever drew Alex asks a question, so the anonymous notes show up.
  for (const p of view.people) {
    const me = await call('GET', '/me', p.key);
    if (me.giftee?.name === 'Alex') await call('POST', '/me/message', p.key, { to: 'giftee', text: 'Crew socks or ankle socks?' });
  }
  await call('POST', '/me/opened', key('Alex'));
  return { admin: g.adminKey, maria: key('Maria'), alex: key('Alex') };
}

function demoBar(keys) {
  const bar = document.createElement('nav');
  bar.className = 'demo-bar';
  bar.setAttribute('aria-label', 'Preview as');
  const label = document.createElement('span');
  label.textContent = 'Preview as';
  bar.append(label);
  const views = [
    ['Organizer', '/o/' + keys.admin],
    ['Maria', '/p/' + keys.maria],
    ['Alex', '/p/' + keys.alex],
    ['New exchange', '/'],
  ];
  const buttons = views.map(([text, path]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', () => {
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      window.SantaApp.navigate(path);
    });
    bar.append(b);
    return b;
  });
  document.body.prepend(bar);
  return buttons;
}

window.addEventListener('DOMContentLoaded', async () => {
  const keys = await seed();
  const buttons = demoBar(keys);
  buttons[1].setAttribute('aria-pressed', 'true');
  window.SantaApp.navigate('/p/' + keys.maria);
});
