/* Secret Santa: the front end.
   Three screens, chosen by the address:
     /           start a new exchange
     /o/<key>    the organizer's page (add people, rules, draw, text letters)
     /p/<key>    a person's private page (sealed letter + wish lists)
   No framework and no build step: plain DOM so it's easy to change. */
(function () {
  'use strict';

  const DEMO = !!window.__SANTA_DEMO__;

  // ---------------------------------------------------------------- site owner settings
  // contact: an email address people can write to about their data (shown on the privacy page).
  // Leave it empty and the privacy page tells people to ask their organizer instead.
  const SITE = { contact: '' };

  // ---------------------------------------------------------------- choices
  const BUDGETS = [10, 15, 20, 25, 30, 50, 75, 100];
  const THEMES = ['Cozy', 'Handmade', 'Books', 'Food & treats', 'Silly', 'Practical'];
  const CATEGORIES = [
    ['books', '📚', 'Books'],
    ['coffee', '☕', 'Coffee & tea'],
    ['treats', '🍫', 'Snacks & sweets'],
    ['cozy', '🧦', 'Cozy stuff'],
    ['home', '🕯️', 'Candles & home'],
    ['kitchen', '🍳', 'Cooking'],
    ['games', '🎲', 'Board games & puzzles'],
    ['videogames', '🎮', 'Video games'],
    ['tech', '🎧', 'Tech & gadgets'],
    ['music', '🎵', 'Music'],
    ['movies', '🎬', 'Movies & TV'],
    ['anime', '🌸', 'Anime & collectibles'],
    ['art', '🎨', 'Art & crafts'],
    ['plants', '🪴', 'Plants & garden'],
    ['outdoors', '🏕️', 'Outdoors'],
    ['sports', '🏐', 'Sports & fitness'],
    ['selfcare', '🛁', 'Self-care'],
    ['jewelry', '💍', 'Jewelry & accessories'],
    ['clothes', '🧥', 'Clothes'],
    ['pets', '🐾', 'Pet stuff'],
    ['giftcards', '💳', 'Gift cards'],
    ['experiences', '🎟️', 'Experiences'],
    ['handmade', '🧶', 'Handmade'],
    ['funny', '🤪', 'Funny gifts'],
    ['stationery', '✏️', 'Stationery'],
  ];
  const CATEGORY = Object.fromEntries(CATEGORIES.map(([id, emoji, label]) => [id, `${emoji} ${label}`]));
  const SIZES = [['top', 'Shirt / top', 'M'], ['bottom', 'Pants', '32x30'], ['shoe', 'Shoes', '9.5'], ['other', 'Other', 'Ring 7, hat L']];
  const FAVORITES = [['color', 'Color', 'Forest green'], ['treat', 'Treat', 'Peppermint bark'], ['drink', 'Drink', 'Oat milk latte'], ['spot', 'Store or restaurant', 'Target, In-N-Out']];

  // ---------------------------------------------------------------- tiny DOM helper
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v; // trusted, static SVG only
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    add(el, kids);
    return el;
  }
  function add(el, kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
  }
  const $app = () => document.getElementById('app');

  // ---------------------------------------------------------------- storage (may be unavailable)
  const store = {
    get(key, fallback = null) {
      try {
        const v = localStorage.getItem(key);
        return v == null ? fallback : JSON.parse(v);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {}
    },
  };
  function remember(entry) {
    const list = store.get('santa:saved', []).filter((e) => e.key !== entry.key);
    list.unshift({ ...entry, at: Date.now() });
    store.set('santa:saved', list.slice(0, 12));
  }

  // A random code for this browser, so people can undo their own claims on shared lists.
  let memoryClaimer = null;
  function deviceClaimer() {
    let t = store.get('santa:claimer', null);
    if (!t) {
      const bytes = crypto.getRandomValues(new Uint8Array(22));
      t = memoryClaimer || Array.from(bytes, (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
      memoryClaimer = t;
      store.set('santa:claimer', t);
    }
    return t;
  }

  // ---------------------------------------------------------------- formatting
  const money = (n) => (n == null ? '' : n % 1 ? `$${n.toFixed(2)}` : `$${n}`);
  function longDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T12:00:00Z');
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  }
  function shortDate(iso) {
    if (!iso) return '';
    return new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  function when(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const mins = Math.round((Date.now() - d) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    if (mins < 60 * 20) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  function prettyPhone(e164) {
    const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164 || '');
    return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164 || '';
  }
  const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();
  function domainOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return 'link';
    }
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  /** "Dec 12" for a timestamp, in the viewer's own time zone. */
  const dayOf = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

  // ---------------------------------------------------------------- API
  async function api(method, path, key, body, headers = {}) {
    if (window.__SANTA_LOCAL_API__) {
      const r = await window.__SANTA_LOCAL_API__({ method, path, token: key, body, claimer: headers['x-claimer'] });
      if (r.status >= 400) throw new Error(r.data.error);
      return JSON.parse(JSON.stringify(r.data));
    }
    let res;
    try {
      res = await fetch('/api' + path, {
        method,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
      });
    } catch {
      throw new Error("Can't reach the site. Check your connection and try again.");
    }
    let data = {};
    try {
      data = await res.json();
    } catch {}
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again in a moment.');
    return data;
  }

  // ---------------------------------------------------------------- routing
  let demoPath = '/';
  const currentPath = () => (DEMO ? demoPath : location.pathname);
  const origin = () => window.__SANTA_ORIGIN__ || location.origin;
  function navigate(path) {
    if (DEMO) {
      demoPath = path;
      start();
      window.scrollTo(0, 0);
    } else {
      location.assign(path);
    }
  }
  function link(path, label, cls) {
    return h('a', { href: path, class: cls, onclick: (e) => { if (DEMO) { e.preventDefault(); navigate(path); } } }, label);
  }

  // ---------------------------------------------------------------- texting
  const isApple = /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);
  function smsHref(phone, body) {
    return `sms:${phone || ''}${isApple ? '&' : '?'}body=${encodeURIComponent(body)}`;
  }
  async function copyText(text) {
    try {
      // Some browsers never settle this promise, so give it a moment, then fall back.
      await Promise.race([navigator.clipboard.writeText(text), new Promise((_, no) => setTimeout(no, 1500))]);
      return true;
    } catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {}
      ta.remove();
      return ok;
    }
  }
  /** A "Text Maria" button: opens Messages with the text filled in. */
  function textButton(label, phone, body, onSent, cls = 'btn btn-primary btn-sm') {
    return h('a', {
      class: cls,
      href: smsHref(phone, body),
      onclick: (e) => {
        if (DEMO) {
          e.preventDefault();
          toast('On your real site, this opens Messages with the text ready. You just tap Send.');
        }
        onSent && setTimeout(onSent, 300);
      },
    }, label);
  }

  const msg = {
    letter: (g, p, url) =>
      p.invitedAt
        ? `🎅 ${p.name}, names have been drawn for ${g.name}! Open your sealed letter to see who you're shopping for: ${url} It's the same link as before, so you can keep adding to your own wish list.`
        : `🎅 ${p.name}, your Secret Santa letter for ${g.name} is here! Open it to see who you're shopping for${g.budget ? ` (limit ${money(g.budget)})` : ''} and to add your own wish list: ${url}`,
    invite: (g, p, url) =>
      `🎄 ${p.name}, you're in the ${g.name} Secret Santa! Tap here to add your wish list and the things you're into: ${url} Once names are drawn, you'll get one more text, and your sealed letter will show up at this same link.`,
    reminder: (g, p, url) => `🎁 This is a reminder from ${g.name}. Check your person's wish list and update yours here: ${url}`,
    lists: (g, p, url) => `🎁 Everyone's wish lists for ${g.name} are open now! See them and mark what you're getting so nobody doubles up: ${url}`,
    organizer: (g, url) => `Your organizer page for ${g.name}. Keep this link to yourself: ${url}`,
  };
  const personUrl = (p) => `${origin()}/p/${p.key}`;

  // ---------------------------------------------------------------- toasts & dialogs
  function toast(text, { error = false, action, onAction, ms = 3800 } = {}) {
    const box = document.getElementById('toasts');
    box.replaceChildren();
    const t = h('div', { class: 'toast' + (error ? ' is-error' : '') }, h('span', null, text));
    if (action) t.append(h('button', { type: 'button', onclick: () => { onAction(); t.remove(); } }, action));
    box.append(t);
    setTimeout(() => t.remove(), ms);
  }
  function dialog(title, content, actions) {
    return new Promise((resolve) => {
      const close = (value) => {
        scrim.remove();
        document.removeEventListener('keydown', onKey);
        resolve(value);
      };
      const onKey = (e) => e.key === 'Escape' && close(null);
      const scrim = h('div', { class: 'scrim', onclick: (e) => e.target === scrim && close(null) },
        h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
          h('h2', null, title),
          h('div', { class: 'stack', style: 'margin-top:.75rem' }, content),
          h('div', { class: 'dialog-actions' }, actions.map((a) =>
            h('button', { type: 'button', class: a.cls || 'btn btn-outline', onclick: () => close(a.value === undefined ? a.label : a.value) }, a.label)))
        ));
      document.addEventListener('keydown', onKey);
      document.body.append(scrim);
      const focusable = scrim.querySelector('input, select, textarea, .dialog-actions button:last-child');
      focusable && focusable.focus();
    });
  }
  const confirmBox = (title, text, yes, cls = 'btn btn-primary') =>
    dialog(title, h('p', null, text), [{ label: 'Cancel', value: false, cls: 'btn btn-ghost' }, { label: yes, value: true, cls }]);

  // ---------------------------------------------------------------- the wax seal
  let sealCount = 0;
  function sealSVG() {
    const id = 'wax' + ++sealCount;
    const radii = [47, 45, 48, 44.5, 46.5, 48, 45, 47, 43.5, 46, 48, 44, 47, 45.5, 48, 46, 44, 47.5, 45, 48, 44.5, 46];
    const pts = radii.map((r, i) => {
      const a = (i / radii.length) * Math.PI * 2;
      return [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
    });
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let d = `M${mid(pts[pts.length - 1], pts[0]).map((n) => n.toFixed(1)).join(' ')}`;
    pts.forEach((p, i) => {
      const m = mid(p, pts[(i + 1) % pts.length]);
      d += ` Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
    });
    const tree = 'M50 31l9 11h-5l8 9h-6l7 9H37l7-9h-6l8-9h-5z M47.5 60h5v6h-5z';
    return `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="${id}" cx="36%" cy="30%" r="80%"><stop offset="0" stop-color="#C2485A"/><stop offset=".5" stop-color="#8C1D2C"/><stop offset="1" stop-color="#5A0F1A"/></radialGradient></defs><path d="${d} Z" fill="url(#${id})"/><circle cx="50" cy="50" r="30.5" fill="#7A1826" opacity=".5"/><circle cx="50" cy="50" r="30.5" fill="none" stroke="#5A0F1A" stroke-width="2"/><circle cx="50.8" cy="51" r="30.5" fill="none" stroke="#D0707C" stroke-width="1" opacity=".45"/><path d="${tree}" fill="#D0707C" opacity=".35" transform="translate(.8 .9)"/><path d="${tree}" fill="#5A0F1A" opacity=".85"/><ellipse cx="35" cy="27" rx="11" ry="5" fill="#fff" opacity=".16" transform="rotate(-32 35 27)"/></svg>`;
  }
  const sealIcon = () => h('span', { html: sealSVG(), 'aria-hidden': 'true', style: 'display:inline-block;width:28px;height:28px' });
  const underlineSVG = '<svg viewBox="0 0 240 14" preserveAspectRatio="none" aria-hidden="true"><path d="M3 9c40-6 80-7 118-4s77 4 116-2" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
  const pocketSVG = '<svg viewBox="0 0 150 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 100 L64 54 M150 100 L86 54" stroke="#D2BD93" stroke-width="1.2" fill="none" vector-effect="non-scaling-stroke"/></svg>';

  // ---------------------------------------------------------------- shared bits
  function topbar(note) {
    return h('header', { class: 'topbar' }, link('/', [sealIcon(), h('span', null, 'Secret Santa')], 'wordmark'), note ? h('div', { class: 'topbar-note' }, note) : null);
  }
  function loadingView() {
    $app().replaceChildren(h('div', { class: 'loading' }, h('span', { html: sealSVG() }), h('p', null, 'Opening…')));
  }
  function errorView(text) {
    $app().replaceChildren(topbar(), h('main', { class: 'wrap error-box stack' },
      h('h1', null, 'This link didn’t open'),
      h('p', { class: 'lede' }, text),
      link('/', 'Go to the start page', 'btn btn-outline')));
  }
  function detailsList(g) {
    const rows = [];
    rows.push(['Limit', g.budget ? money(g.budget) : 'No limit']);
    if (g.date) rows.push(['Exchange', shortDate(g.date)]);
    if (g.place) rows.push(['Where', g.place]);
    if (g.theme) rows.push(['Theme', g.theme]);
    return h('dl', { class: 'details' }, rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
  }

  /** Chips that work like radio buttons, with an optional "Other" text box. */
  function chipPicker({ options, value, otherLabel, otherType = 'text', otherPlaceholder, noneLabel }) {
    let current = value;
    const isPreset = (v) => v == null || v === '' || options.some((o) => String(o.value) === String(v));
    const other = h('input', {
      type: otherType === 'money' ? 'text' : otherType,
      inputmode: otherType === 'money' ? 'decimal' : null,
      placeholder: otherPlaceholder,
      value: isPreset(value) ? '' : value,
      'aria-label': otherLabel,
      oninput: () => { current = other.value; },
    });
    const otherWrap = h('div', { style: 'margin-top:.5rem', hidden: isPreset(value) }, other);
    const chips = [];
    const choose = (v, chip) => {
      chips.forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
      otherWrap.hidden = chip.dataset.other !== '1';
      if (chip.dataset.other === '1') {
        current = other.value;
        other.focus();
      } else current = v;
    };
    const all = [];
    if (noneLabel) all.push({ label: noneLabel, value: '' });
    all.push(...options);
    for (const o of all) {
      const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(String(o.value) === String(value ?? '')) }, o.label);
      chip.addEventListener('click', () => choose(o.value, chip));
      chips.push(chip);
    }
    if (otherLabel) {
      const chip = h('button', { type: 'button', class: 'chip', 'data-other': '1', 'aria-pressed': String(!isPreset(value)) }, otherLabel);
      chip.addEventListener('click', () => choose(null, chip));
      chips.push(chip);
    }
    return { el: h('div', null, h('div', { class: 'chips' }, chips), otherWrap), get: () => current };
  }
  const budgetPicker = (value) =>
    chipPicker({ options: BUDGETS.map((b) => ({ label: money(b), value: b })), value, noneLabel: 'No limit', otherLabel: 'Other amount', otherType: 'money', otherPlaceholder: '$40' });
  const themePicker = (value) =>
    chipPicker({ options: THEMES.map((t) => ({ label: t, value: t })), value, noneLabel: 'Anything goes', otherLabel: 'Something else', otherPlaceholder: 'Something red' });

  function field(labelText, input, hint) {
    const id = 'f' + Math.random().toString(36).slice(2, 8);
    if (input.tagName && !input.id) input.id = id;
    return h('div', { class: 'field' }, h('label', { for: input.id || id }, labelText, hint ? h('span', { class: 'hint' }, ' ' + hint) : null), input);
  }
  const groupField = (labelText, el, hint) => h('div', { class: 'field' }, h('span', { class: 'label' }, labelText, hint ? h('span', { class: 'hint' }, ' ' + hint) : null), el);

  // ================================================================ START PAGE
  function viewLanding() {
    const saved = store.get('santa:saved', []);
    const flash = store.get('santa:flash', null);
    if (flash) {
      store.set('santa:flash', null);
      setTimeout(() => toast(flash), 200);
    }
    const name = h('input', { type: 'text', placeholder: 'Family Christmas', autocomplete: 'off', maxlength: 80 });
    const yourName = h('input', { type: 'text', placeholder: 'Your first name', autocomplete: 'given-name', maxlength: 40 });
    const yourPhone = h('input', { type: 'tel', placeholder: '(714) 555-0123', autocomplete: 'tel', inputmode: 'tel' });
    const plays = h('input', { type: 'checkbox', checked: true });
    const budget = budgetPicker(25);
    const date = h('input', { type: 'date' });
    const place = h('input', { type: 'text', placeholder: "Grandma's house", maxlength: 120 });
    const theme = themePicker('');
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Create the exchange');

    const form = h('form', {
      class: 'panel stack',
      onsubmit: async (e) => {
        e.preventDefault();
        if (!name.value.trim()) return name.focus(), toast('Give the exchange a name first.', { error: true });
        if (!yourName.value.trim()) return yourName.focus(), toast('Add your name so people know who’s organizing.', { error: true });
        submit.disabled = true;
        submit.textContent = 'Creating…';
        try {
          const r = await api('POST', '/groups', null, {
            name: name.value,
            organizerName: yourName.value,
            organizerPhone: yourPhone.value,
            organizerPlays: plays.checked,
            budget: budget.get(),
            date: date.value,
            place: place.value,
            theme: theme.get(),
          });
          remember({ kind: 'organizer', key: r.adminKey, name: name.value.trim() });
          if (r.organizerKey) remember({ kind: 'letter', key: r.organizerKey, name: name.value.trim() });
          store.set('santa:fresh:' + r.adminKey, true);
          navigate('/o/' + r.adminKey);
        } catch (err) {
          toast(err.message, { error: true });
          submit.disabled = false;
          submit.textContent = 'Create the exchange';
        }
      },
    },
      h('h2', null, 'Start a gift exchange'),
      field('Name of the exchange', name),
      h('div', { class: 'field-row' }, field('Your name', yourName), field('Your mobile', yourPhone, '(optional)')),
      h('label', { class: 'checkline' }, plays, h('span', null, 'I’m in the draw too')),
      groupField('Spending limit', budget.el),
      h('div', { class: 'field-row' }, field('Exchange day', date, '(optional)'), field('Where', place, '(optional)')),
      groupField('Gift theme', theme.el, '(optional)'),
      submit
    );

    $app().replaceChildren(
      topbar(),
      h('main', { class: 'wrap' },
        h('section', { class: 'hero' },
          h('div', { class: 'hero-art', html: heroEnvelopeSVG() }),
          h('h1', null, 'Draw names and send each person a sealed letter from Santa.'),
          h('p', { class: 'lede' }, 'Each person gets a private text with a sealed letter from Santa that says who they’re shopping for, plus that person’s wish list. Nobody needs an app or an account.'),
          h('p', { class: 'small muted' }, 'The site is free to use. Phone numbers are erased a month after your exchange, and you can delete everything whenever you like.')
        ),
        saved.length
          ? h('section', { class: 'panel' },
              h('h3', null, 'On this phone'),
              h('ul', { class: 'saved-list' }, saved.map((s) => {
                const [prefix, label] = { organizer: ['/o/', 'Organizer page'], letter: ['/p/', 'My letter'], list: ['/l/', 'My wish list'], shared: ['/s/', 'Shared with me'] }[s.kind] || ['/p/', ''];
                return h('li', null, link(prefix + s.key, [s.name, h('span', null, label)]));
              })))
          : null,
        form,
        listStarter()
      ),
      h('footer', { class: 'foot' }, 'Matches are drawn and kept on the server. The organizer can’t see who has who. ', link('/privacy', 'Privacy'))
    );
  }
  /** "Just want a wish list?" on the start page. */
  function listStarter() {
    const name = h('input', { type: 'text', placeholder: 'Your first name', autocomplete: 'given-name', maxlength: 40 });
    const go = h('button', { type: 'submit', class: 'btn btn-outline' }, 'Make my list');
    return h('form', {
      class: 'panel stack',
      onsubmit: async (e) => {
        e.preventDefault();
        if (!name.value.trim()) return name.focus(), toast('Add your name so people know whose list it is.', { error: true });
        go.disabled = true;
        try {
          const r = await api('POST', '/lists', null, { ownerName: name.value });
          remember({ kind: 'list', key: r.ownerKey, name: `${name.value.trim()}’s wish list` });
          store.set('santa:own-share:' + r.shareKey, true);
          store.set('santa:fresh-list:' + r.ownerKey, true);
          navigate('/l/' + r.ownerKey);
        } catch (err) {
          toast(err.message, { error: true });
          go.disabled = false;
        }
      },
    },
      h('h2', null, 'Just want a wish list?'),
      h('p', { class: 'muted' }, 'Make one and send the link to anyone. They can mark what they’re getting so nobody doubles up, and you’ll never see what’s been claimed.'),
      field('Your name', name),
      go);
  }

  function heroEnvelopeSVG() {
    return `<svg viewBox="0 0 150 110" aria-hidden="true"><rect x="3" y="12" width="144" height="94" rx="5" fill="#EEDFC0"/><path d="M3 106 L68 62 M147 106 L82 62" stroke="#D2BD93" stroke-width="1.2"/><path d="M3 17 Q3 12 8 12 H142 Q147 12 147 17 L75 70 Z" fill="#E7D5B0"/><g transform="translate(57 52) scale(.36)">${sealSVG().replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`;
  }

  // ================================================================ ORGANIZER PAGE
  async function viewOrganizer(key) {
    loadingView();
    let data;
    try {
      data = await api('GET', '/admin', key);
    } catch (err) {
      return errorView(err.message);
    }
    const st = { key, data, editing: null, sending: null };
    remember({ kind: 'organizer', key, name: data.group.name });
    renderOrganizer(st);
  }

  function renderOrganizer(st) {
    const { data, key } = st;
    const g = data.group;
    const people = data.people;
    const drawn = !!g.drawnAt;
    const byId = Object.fromEntries(people.map((p) => [p.id, p]));
    const orgUrl = `${origin()}/o/${key}`;
    const me = people.find((p) => p.isOrganizer);

    const update = (next, note) => {
      st.data = next;
      if (next.drawReset) toast('That change cleared the draw. Draw names again when you’re ready.');
      else if (note) toast(note);
      renderOrganizer(st);
    };
    const run = async (fn, note) => {
      try {
        update(await fn(), note);
      } catch (err) {
        toast(err.message, { error: true });
      }
    };
    const warnDraw = async (what) =>
      !drawn || (await confirmBox('Clear the draw?', `${what} clears the names you already drew. You’ll draw again, and everyone keeps the same link.`, 'Clear and continue'));

    // --- save-your-link banner
    const fresh = store.get('santa:fresh:' + key, false);
    const banner = fresh
      ? h('section', { class: 'panel panel-dark stack' },
          h('h3', null, 'Save this page'),
          h('p', { class: 'muted' }, 'This link is your organizer key. Anyone who has it can manage the exchange, so keep it to yourself.'),
          h('div', { class: 'row' },
            me?.phone || g.organizerPhone
              ? textButton('Text it to me', me?.phone || g.organizerPhone, msg.organizer(g, orgUrl), null, 'btn btn-outline btn-sm')
              : null,
            h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: async () => toast((await copyText(orgUrl)) ? 'The link is copied.' : 'Couldn’t copy. Copy it from the address bar.') }, 'Copy link'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { store.set('santa:fresh:' + key, false); renderOrganizer(st); } }, 'Done')))
      : null;

    // --- 1. people
    const nameIn = h('input', { type: 'text', placeholder: 'Name', maxlength: 40, 'aria-label': 'Name', autocomplete: 'off' });
    const phoneIn = h('input', { type: 'tel', placeholder: 'Mobile number', inputmode: 'tel', 'aria-label': 'Mobile number', autocomplete: 'off' });
    const addForm = h('form', {
      class: 'add-person',
      onsubmit: async (e) => {
        e.preventDefault();
        if (!nameIn.value.trim()) return nameIn.focus();
        if (!(await warnDraw('Adding someone'))) return;
        try {
          const next = await api('POST', '/admin/people', key, { name: nameIn.value, phone: phoneIn.value });
          update(next, `${nameIn.value.trim()} is on the list.`);
          const again = $app().querySelector('.add-person input');
          again && again.focus();
        } catch (err) {
          toast(err.message, { error: true });
        }
      },
    }, nameIn, phoneIn, h('button', { type: 'submit', class: 'btn btn-pine' }, 'Add'));

    const personRow = (p) => {
      const status = [];
      if (p.wishItems) status.push(h('span', { class: 'tag' }, `Wish list: ${plural(p.wishItems, 'idea', 'ideas')}`));
      else if (p.wishExtras) status.push(h('span', { class: 'tag' }, 'Wish list started'));
      else status.push(h('span', { class: 'tag tag-wait' }, 'No wish list yet'));
      if (drawn) status.push(p.openedAt && p.openedAt >= g.drawnAt ? h('span', { class: 'tag' }, 'Opened letter') : h('span', { class: 'tag tag-wait' }, 'Letter unopened'));
      const editing = st.editing === p.id;
      const row = h('li', { class: 'person' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(p.name)),
        h('div', null,
          h('div', { class: 'person-name' }, p.name, p.isOrganizer ? h('span', { class: 'hint' }, ' (you)') : null),
          h('div', { class: 'person-meta' }, h('span', null, p.phone ? prettyPhone(p.phone) : 'No number'), status)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Edit ${p.name}`, 'aria-expanded': String(editing), onclick: () => { st.editing = editing ? null : p.id; renderOrganizer(st); } },
          h('span', { html: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>' })));
      if (editing) {
        const n = h('input', { type: 'text', value: p.name, maxlength: 40 });
        const ph = h('input', { type: 'tel', value: p.phone ? prettyPhone(p.phone) : '', inputmode: 'tel', placeholder: 'Mobile number' });
        row.append(h('div', { class: 'person-edit stack', style: '--gap:.75rem' },
          h('div', { class: 'field-row' }, field('Name', n), field('Mobile', ph)),
          h('div', { class: 'row-between' },
            h('button', { type: 'button', class: 'btn btn-danger btn-sm', onclick: async () => {
              const ok = await confirmBox(`Remove ${p.name}?`, drawn ? `This also clears the draw. ${p.name}’s link and wish list will stop working.` : `${p.name}’s link and wish list will stop working.`, 'Remove', 'btn btn-danger');
              if (!ok) return;
              st.editing = null;
              run(() => api('DELETE', `/admin/people/${p.id}`, key), `${p.name} is off the list.`);
            } }, 'Remove'),
            h('button', { type: 'button', class: 'btn btn-pine btn-sm', onclick: () => {
              st.editing = null;
              run(() => api('PATCH', `/admin/people/${p.id}`, key, { name: n.value, phone: ph.value }), 'Your changes are saved.');
            } }, 'Save'))));
      }
      return row;
    };

    const stepPeople = h('section', { class: 'panel step' + (people.length >= 3 ? ' is-done' : '') },
      h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '1'), h('h2', null, 'Add everyone'),
        h('p', { class: 'muted small' }, people.length ? `${plural(people.length, 'person', 'people')} so far. Use mobile numbers so you can text each person their link.` : 'Add each person’s name and mobile number.')),
      people.length ? h('ul', { class: 'people' }, people.map(personRow)) : null,
      addForm
    );

    // --- 2. rules
    const selA = h('select', { 'aria-label': 'First person' }, h('option', { value: '' }, 'Choose…'), people.map((p) => h('option', { value: p.id }, p.name)));
    const selB = h('select', { 'aria-label': 'Second person' }, h('option', { value: '' }, 'Choose…'), people.map((p) => h('option', { value: p.id }, p.name)));
    const saveRules = async (rules, note) => {
      if (!(await warnDraw('Changing the rules'))) return;
      run(() => api('PUT', '/admin/rules', key, { rules }), note);
    };
    const stepRules = h('section', { class: 'panel step' },
      h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '2'), h('h2', null, 'Keep pairs apart'),
        h('p', { class: 'muted small' }, 'This step is optional. Couples or people who live together won’t draw each other.')),
      data.rules.length
        ? h('ul', { class: 'rules' }, data.rules.map(([a, b], i) =>
            h('li', null, h('span', null, `${byId[a]?.name} and ${byId[b]?.name}`),
              h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove rule for ${byId[a]?.name} and ${byId[b]?.name}`,
                onclick: () => saveRules(data.rules.filter((_, j) => j !== i), 'That rule is removed.') },
                h('span', { html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' })))))
        : null,
      people.length >= 2
        ? h('div', { class: 'rule-add' }, selA, selB, h('button', { type: 'button', class: 'btn btn-outline', onclick: () => {
            if (!selA.value || !selB.value) return toast('Pick two people.', { error: true });
            if (selA.value === selB.value) return toast('Pick two different people.', { error: true });
            saveRules([...data.rules, [selA.value, selB.value]], 'That rule is added.');
          } }, 'Keep apart'))
        : h('p', { class: 'small muted', style: 'margin-top:.75rem' }, 'Add people first.')
    );

    // --- 3. wish-list invites (first text)
    const started = people.filter((p) => p.wishItems || p.wishExtras).length;
    const invitable = people.filter((p) => !p.isOrganizer);
    const invited = invitable.filter((p) => p.invitedAt).length;
    const inviteRows = h('div', { style: 'margin-top:.5rem' }, people.map((p) => sendRow(st, p, 'invite')));
    let inviteBody;
    if (!people.length) inviteBody = h('p', { class: 'small muted', style: 'margin-top:.75rem' }, 'Add people first.');
    else if (drawn && !st.showInvites) {
      inviteBody = h('div', { class: 'row-between', style: 'margin-top:.75rem' },
        h('span', { class: 'small muted' }, `${invited} of ${invitable.length} invited. ${started} of ${people.length} started a wish list.`),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { st.showInvites = true; renderOrganizer(st); } }, 'Show'));
    } else {
      inviteBody = [
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': people.length, 'aria-valuenow': started, 'aria-label': 'Wish lists started' },
          h('span', { style: `width:${(started / people.length) * 100}%` })),
        h('p', { class: 'small muted', style: 'margin-top:.375rem' }, `${started} of ${people.length} have started a wish list`),
        inviteRows,
      ];
    }
    const stepInvite = h('section', { class: 'panel step' + (invited === invitable.length && invitable.length ? ' is-done' : ''), 'data-step': 'invite' },
      h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '3'), h('h2', null, 'Text wish-list invites'),
        h('p', { class: 'muted small' }, 'Each tap opens Messages with that person’s private link already typed. They add gift ideas and the things they’re into. Their list stays open to edit all season.')),
      inviteBody);

    // --- 4. draw
    const waiting = people.length - started;
    const stepDraw = h('section', { class: 'panel step' + (drawn ? ' is-done' : ''), 'data-step': 'draw' },
      h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '4'), h('h2', null, drawn ? 'Names are drawn' : 'Draw names'),
        h('p', { class: 'muted small' }, drawn
          ? `Names were drawn ${when(g.drawnAt)}. The matches are sealed, so even this page can’t show them.`
          : people.length < 3 ? 'Add at least 3 people, then draw.'
          : waiting ? `${plural(waiting, 'person hasn’t', 'people haven’t')} started a wish list yet. You can wait for them or draw now. Everyone can keep adding to their list after the draw.`
          : 'Everyone has started a wish list. Each person gets one person to shop for, and nobody draws themselves.')),
      h('div', { class: 'row', style: 'margin-top:1rem' },
        drawn
          ? h('button', { type: 'button', class: 'btn btn-outline', onclick: async () => {
              const ok = await confirmBox('Draw again?', 'Everyone gets a new person. Their link stays the same, but anyone who already opened a letter will see a different name, so text everyone to let them know.', 'Draw again');
              if (ok) run(() => api('POST', '/admin/draw', key), 'The names were drawn again.');
            } }, 'Draw again')
          : h('button', { type: 'button', class: 'btn btn-primary', disabled: people.length < 3, onclick: async () => {
              const ok = await confirmBox(`Draw names for ${plural(people.length, 'person', 'people')}?`, 'Do this once everyone is on the list. Adding someone later means drawing again.', 'Draw names');
              if (ok) run(() => api('POST', '/admin/draw', key), 'The names are drawn. Now text everyone their letter.');
            } }, 'Draw names'))
    );

    // --- 5. send letters (second text)
    let stepSend = null;
    if (drawn) {
      const toText = people.filter((p) => !p.isOrganizer);
      const sent = toText.filter((p) => p.letterSentAt && p.letterSentAt >= g.drawnAt).length;
      stepSend = h('section', { class: 'panel step' + (sent === toText.length ? ' is-done' : ''), 'data-step': 'letters' },
        h('div', { class: 'step-head' }, h('span', { class: 'step-num' }, '5'), h('h2', null, 'Text everyone their letter'),
          h('p', { class: 'muted small' }, 'Each letter goes to the same link as the invite. The text doesn’t say who they drew, so you stay surprised too. Wish lists keep updating, and each Santa sees the changes.')),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': toText.length, 'aria-valuenow': sent, 'aria-label': 'Letters texted' },
          h('span', { style: `width:${toText.length ? (sent / toText.length) * 100 : 0}%` })),
        h('p', { class: 'small muted', style: 'margin-top:.375rem' }, `${sent} of ${toText.length} texted`),
        h('div', { style: 'margin-top:.5rem' }, people.map((p) => sendRow(st, p, 'letter')))
      );
    }

    // --- reminders
    const extras = drawn
      ? h('section', { class: 'panel' },
          h('h3', null, 'Nudge everyone'),
          h('p', { class: 'small muted', style: 'margin-top:.25rem' }, 'Send a reminder to check their person’s wish list and fill in their own.'),
          h('button', { type: 'button', class: 'btn btn-outline btn-sm', style: 'margin-top:.75rem', onclick: () => sendSheet(st, 'reminder') }, 'Send reminders'))
      : null;

    $app().replaceChildren(
      topbar('Organizer'),
      h('main', { class: 'wrap' },
        h('section', { style: 'padding-top:1rem' },
          h('h1', null, g.name),
          detailsList(g),
          h('div', { class: 'row', style: 'margin-top:.5rem' },
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', style: 'padding-left:0', onclick: () => editDetails(st) }, 'Edit details'),
            me ? link('/p/' + me.key, 'Open my own letter', 'btn btn-ghost btn-sm') : null)),
        banner, stepPeople, stepRules, stepInvite, stepDraw, stepSend, extras,
        listsPanel(st),
        h('section', { class: 'panel' },
          h('h3', null, 'When it’s over'),
          h('p', { class: 'small muted', style: 'margin-top:.25rem' },
            g.phonesErasedAt ? 'Phone numbers have been erased. ' : `Phone numbers are erased on ${longDate(g.phonesEraseOn)}. `,
            'Everyone’s lists stay as long as people keep using them, and everything is deleted after a year with no visits. You can delete it all now.'),
          h('button', { type: 'button', class: 'btn btn-danger btn-sm', style: 'margin-top:.75rem', onclick: () => deleteExchange(st) }, 'Delete this exchange'))
      ),
      h('footer', { class: 'foot' }, 'Bookmark this page. It’s the only way back to the organizer tools. ', link('/privacy', 'Privacy'))
    );
  }

  /** After the exchange, everyone's wish lists open to the whole group. */
  function listsPanel(st) {
    const g = st.data.group;
    const openNow = async () => {
      const ok = await confirmBox('Open everyone’s lists now?', 'Everyone in the exchange will be able to see each other’s wish lists and mark what they’re getting. Nobody sees what’s been claimed on their own list.', 'Open lists');
      if (!ok) return;
      try {
        st.data = await api('POST', '/admin/open-lists', st.key);
        toast('Everyone’s lists are open.');
        renderOrganizer(st);
      } catch (err) {
        toast(err.message, { error: true });
      }
    };
    if (g.listsOpen) {
      return h('section', { class: 'panel' },
        h('h3', null, 'Everyone’s lists are open'),
        h('p', { class: 'small muted', style: 'margin-top:.25rem' }, 'Everyone in the group can see each other’s wish lists and mark what they’re getting, so they work as Christmas lists too.'),
        h('button', { type: 'button', class: 'btn btn-outline btn-sm', style: 'margin-top:.75rem', onclick: () => sendSheet(st, 'lists') }, 'Tell everyone'));
    }
    return h('section', { class: 'panel' },
      h('h3', null, 'After the exchange'),
      h('p', { class: 'small muted', style: 'margin-top:.25rem' }, g.listsOpenOn
        ? `On ${dayOf(g.listsOpenOn)}, the day after your exchange, everyone’s wish lists open to the whole group so they work as Christmas lists too.`
        : 'If you add an exchange day, everyone’s wish lists open to the whole group the day after. You can also open them yourself.'),
      h('button', { type: 'button', class: 'btn btn-outline btn-sm', style: 'margin-top:.75rem', onclick: openNow }, 'Open them now'));
  }

  async function deleteExchange(st) {
    const g = st.data.group;
    const ok = await confirmBox(`Delete ${g.name}?`, 'Everyone’s links, wish lists and notes are erased right away, and the matches are gone for good. This can’t be undone.', 'Delete everything', 'btn btn-danger');
    if (!ok) return;
    try {
      await api('DELETE', '/admin', st.key);
      store.set('santa:saved', store.get('santa:saved', []).filter((e) => e.key !== st.key && !st.data.people.some((p) => p.key === e.key)));
      store.set('santa:flash', `${g.name} is deleted.`);
      navigate('/');
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  function sendRow(st, p, kind) {
    const g = st.data.group;
    const stamp = { invite: 'invitedAt', letter: 'letterSentAt', reminder: 'remindedAt', lists: 'listsTextAt' }[kind];
    const done = p[stamp] && (kind !== 'letter' || p[stamp] >= g.drawnAt);
    const ownLetter = p.isOrganizer && kind === 'letter';
    const ownInvite = p.isOrganizer && kind === 'invite';
    const wishTag = p.wishItems
      ? h('span', { class: 'tag' }, `Wish list: ${plural(p.wishItems, 'idea', 'ideas')}`)
      : p.wishExtras ? h('span', { class: 'tag' }, 'Wish list started') : h('span', { class: 'tag tag-wait' }, 'No wish list yet');
    const body = msg[kind](g, p, personUrl(p));
    const mark = async () => {
      try {
        st.data = await api('POST', '/admin/mark', st.key, { personId: p.id, kind });
        renderOrganizer(st);
        if (st.sending) st.sending();
      } catch {}
    };
    const actions = [];
    if (ownLetter || ownInvite) {
      actions.push(link('/p/' + p.key, 'Open mine', 'btn btn-outline btn-sm'));
    } else if (p.phone) {
      actions.push(textButton(done ? 'Text again' : `Text ${p.name}`, p.phone, body, mark, done ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm'));
    } else {
      actions.push(h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: async () => {
        toast((await copyText(body)) ? `Copied ${p.name}’s message. Send it however you reach them.` : 'Couldn’t copy on this device.');
        mark();
      } }, 'Copy message'));
    }
    return h('div', { class: 'send-row' },
      h('div', null,
        h('div', { class: 'person-name' }, p.name, p.isOrganizer ? h('span', { class: 'hint' }, ' (you)') : null),
        h('div', { class: 'person-meta' },
          ownInvite ? wishTag
          : ownLetter
            ? (p.openedAt && p.openedAt >= g.drawnAt ? h('span', { class: 'tag' }, 'You opened yours') : h('span', { class: 'tag tag-wait' }, 'Open yours when you’re ready'))
            : done ? h('span', { class: 'tag' }, `Texted ${when(p[stamp])}`) : h('span', { class: 'tag tag-wait' }, p.phone ? 'Not texted yet' : 'No number. Copy the message instead.'),
          kind === 'invite' && !ownInvite ? wishTag : null)),
      h('div', { class: 'row' }, actions));
  }

  function sendSheet(st, kind) {
    const title = { invite: 'Text wish-list invites', reminder: 'Send reminders', lists: 'Tell everyone the lists are open' }[kind];
    const intro = {
      invite: 'Each person gets their private link now so they can start a wish list. When you draw names, their letter shows up at the same link.',
      reminder: 'This sends a short reminder to check their person’s wish list and update their own.',
      lists: 'This tells everyone the lists are open and includes each person’s own link.',
    }[kind];
    const list = h('div');
    const fill = () => list.replaceChildren(...st.data.people.filter((p) => !(p.isOrganizer && kind !== 'reminder')).map((p) => sendRow(st, p, kind)));
    fill();
    st.sending = fill;
    dialog(title, [h('p', { class: 'muted' }, intro), list], [{ label: 'Done', cls: 'btn btn-pine' }]).then(() => { st.sending = null; });
  }

  async function editDetails(st) {
    const g = st.data.group;
    const name = h('input', { type: 'text', value: g.name, maxlength: 80 });
    const budget = budgetPicker(g.budget ?? '');
    const date = h('input', { type: 'date', value: g.date || '' });
    const place = h('input', { type: 'text', value: g.place || '', maxlength: 120, placeholder: "Grandma's house" });
    const theme = themePicker(g.theme || '');
    const notes = h('textarea', { maxlength: 500, placeholder: 'Wrap it, bring it, no gag gifts…' }, g.notes || '');
    const ok = await dialog('Exchange details', [
      field('Name', name),
      groupField('Spending limit', budget.el),
      h('div', { class: 'field-row' }, field('Exchange day', date), field('Where', place)),
      groupField('Gift theme', theme.el),
      field('Note for everyone', notes, '(shows on every letter)'),
    ], [{ label: 'Cancel', value: false, cls: 'btn btn-ghost' }, { label: 'Save details', value: true, cls: 'btn btn-pine' }]);
    if (!ok) return;
    try {
      st.data = await api('PATCH', '/admin/group', st.key, {
        name: name.value, budget: budget.get() || null, date: date.value, place: place.value, theme: theme.get() || '', notes: notes.value,
      });
      toast('Details saved. Everyone’s letter shows the update.');
      renderOrganizer(st);
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  // ================================================================ PERSON PAGE
  async function viewParticipant(key) {
    loadingView();
    let data;
    try {
      data = await api('GET', '/me', key);
    } catch (err) {
      return errorView(err.message);
    }
    remember({ kind: 'letter', key, name: data.group.name });
    const pt = { key, data, tab: 'letter', draft: JSON.parse(JSON.stringify(data.wish)), savePath: '/me/wish', saveTimer: null, saving: false, dirty: false };
    if (!data.group.drawnAt) pt.tab = 'wish';
    if (data.everyone) pt.tab = 'everyone';
    activePt = pt;
    renderParticipant(pt);
  }

  // When someone comes back to the tab, refresh their letter page (their
  // person may have added ideas), and save any unsaved wish-list edits on the way out.
  let activePt = null;
  document.addEventListener('visibilitychange', async () => {
    const pt = activePt;
    if (!pt || !$app().contains(document.querySelector('.tabs'))) return;
    if (document.visibilityState === 'hidden' && pt.dirty) flushSave(pt, true);
    if (document.visibilityState === 'visible' && pt.tab !== 'wish' && !pt.replay && pt.savePath === '/me/wish') {
      try {
        pt.data = await api('GET', '/me', pt.key);
        if (activePt === pt) renderParticipant(pt);
      } catch {}
    }
  });

  const openedKey = (pt) => `santa:opened:${pt.key}:${pt.data.group.drawnAt}`;
  const seenNotesKey = (pt) => `santa:notes-seen:${pt.key}`;
  function unreadFromSanta(pt) {
    const last = pt.data.withSanta.filter((m) => m.by === 'santa').pop();
    return !!last && last.at > (store.get(seenNotesKey(pt), '') || '');
  }

  function renderParticipant(pt) {
    const { data } = pt;
    const g = data.group;
    const tabBtn = (id, label, dot) =>
      h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(pt.tab === id), onclick: () => { pt.tab = id; renderParticipant(pt); } }, label, dot ? h('span', { class: 'dot', 'aria-label': 'new note' }) : null);

    if (pt.tab === 'everyone' && !data.everyone) pt.tab = 'letter';
    const body = pt.tab === 'letter' ? letterTab(pt) : pt.tab === 'everyone' ? everyoneTab(pt) : wishTab(pt);
    const tabs = [tabBtn('letter', 'Your letter'), tabBtn('wish', 'Your list', unreadFromSanta(pt)), data.everyone ? tabBtn('everyone', 'Everyone') : null].filter(Boolean);
    $app().replaceChildren(
      topbar(g.name),
      h('main', { class: 'wrap' },
        h('div', { class: 'tabs', role: 'tablist', style: `--tabs:${tabs.length}` }, tabs),
        body),
      h('footer', { class: 'foot' }, `Organized by ${g.organizerName}. This link is just for you, so don’t forward it. `, link('/privacy', 'Privacy')),
      h('div', { class: 'savebar is-quiet', id: 'savebar' }, 'Saved')
    );
  }

  // ---------- letter tab
  function letterTab(pt) {
    const { data } = pt;
    const g = data.group;
    if (!g.drawnAt || !data.giftee) {
      return h('section', { class: 'stack', style: 'padding-top:1rem' },
        h('div', { class: 'hero-art', style: 'width:120px;opacity:.75', html: heroEnvelopeSVG() }),
        h('h1', null, `Hi, ${data.me.name}`),
        h('p', { class: 'lede' }, `Names haven’t been drawn yet. When ${g.organizerName} draws them, you’ll get a text, and your sealed letter will appear right here at this same link.`),
        detailsList(g),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { pt.tab = 'wish'; renderParticipant(pt); } }, 'Start your wish list'));
    }
    const opened = data.letterOpened || store.get(openedKey(pt), false);
    if (!opened || pt.replay) return envelopeStage(pt);
    return openedLetter(pt);
  }

  function envelopeStage(pt) {
    const { data } = pt;
    const env = h('div', { class: 'env is-sealed' },
      h('div', { class: 'env-back' }),
      h('div', { class: 'env-letter', 'aria-hidden': 'true' }, h('div', { class: 'scribble' }, `Dear ${data.me.name},`)),
      h('div', { class: 'env-pocket', html: pocketSVG }),
      h('div', { class: 'env-to' }, `For ${data.me.name}`),
      h('div', { class: 'env-flap' }, h('div', { class: 'flap-face flap-out' }), h('div', { class: 'flap-face flap-in' })),
      h('button', { type: 'button', class: 'env-seal', 'aria-label': 'Break the seal and open your letter' },
        h('span', { class: 'half half-l', html: sealSVG() }), h('span', { class: 'half half-r', html: sealSVG() })));
    const hint = h('p', { class: 'stage-hint' }, 'Tap the seal to open');
    const stage = h('section', { class: 'stage' }, env, hint);

    const open = () => {
      pt.replay = false;
      store.set(openedKey(pt), true);
      if (!data.letterOpened) api('POST', '/me/opened', pt.key).catch(() => {});
      data.letterOpened = true;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) return renderParticipant(pt);
      hint.style.visibility = 'hidden';
      env.classList.remove('is-sealed');
      env.classList.add('is-cracking');
      setTimeout(() => env.classList.add('is-open'), 380);
      setTimeout(() => env.classList.add('is-under'), 760);
      setTimeout(() => env.classList.add('is-out'), 980);
      setTimeout(() => stage.classList.add('is-leaving'), 1950);
      setTimeout(() => { renderParticipant(pt); window.scrollTo({ top: 0 }); }, 2350);
    };
    env.querySelector('.env-seal').addEventListener('click', open);
    return stage;
  }

  function openedLetter(pt) {
    const { data } = pt;
    const g = data.group;
    const giftee = data.giftee;
    const lines = [];
    const bring = [g.place ? `bring it to ${g.place}` : '', g.date ? `on ${longDate(g.date)}` : ''].filter(Boolean).join(' ');
    if (g.budget) lines.push(`Keep the gift under ${money(g.budget)}${bring ? ` and ${bring}` : ''}.`);
    else if (bring) lines.push(`Please ${bring}.`);
    if (g.theme) lines.push(`This year’s theme is ${g.theme}.`);
    if (g.notes) lines.push(g.notes);

    const letter = h('article', { class: 'letter', 'aria-label': 'Your letter from Santa' },
      h('p', null, `Dear ${data.me.name},`),
      h('p', null, 'I’ve checked my list twice, and this year I need your help. You are the Secret Santa for',
        h('span', { class: 'giftee' }, giftee.name),
        h('span', { class: 'underline', style: 'display:block', html: underlineSVG })),
      lines.length ? h('p', null, lines.join(' ')) : null,
      h('p', null, 'Please don’t tell anyone.'),
      h('p', { class: 'signoff' }, 'Love, Santa'));

    return h('section', null,
      letter,
      h('div', { class: 'letter-actions' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { pt.replay = true; renderParticipant(pt); } }, 'Open the envelope again')),
      gifteeWishList(g, giftee, pt),
      notesThread(pt, 'giftee'));
  }

  /**
   * Read-only view of someone's wish list. With onClaim, each idea gets an
   * "I'm getting this" button; claims by others just say "Claimed".
   * Returns a container that redraws itself after a claim.
   */
  function wishView({ name, wish, budget, claims, onClaim, isNew }) {
    const box = h('div');
    let current = claims || {};
    const draw = () => {
      const w = wish;
      const blocks = [];
      if (w.items.length) {
        blocks.push(h('ul', { class: 'items' }, w.items.map((it) => {
          const over = budget && it.price && it.price > budget;
          const c = current[it.id];
          let claimRow = null;
          if (onClaim) {
            const act = async (claim, btn) => {
              btn.disabled = true;
              try {
                current = await onClaim(it, claim);
                draw();
                toast(claim ? `You claimed it. ${name} won’t see that.` : 'You unclaimed it.');
              } catch (err) {
                toast(err.message, { error: true });
                btn.disabled = false;
              }
            };
            if (c?.mine) {
              claimRow = h('div', { class: 'claim-row' }, h('span', { class: 'tag' }, '✓ You’re getting this'),
                h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: (e) => act(false, e.currentTarget) }, 'Undo'));
            } else if (c) {
              claimRow = h('div', { class: 'claim-row' }, h('span', { class: 'tag tag-wait' }, 'Claimed'));
            } else {
              claimRow = h('div', { class: 'claim-row' },
                h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: (e) => act(true, e.currentTarget) }, 'I’m getting this'));
            }
          }
          const fresh = isNew && isNew(it);
          return h('li', { class: 'item' + (fresh ? ' is-new' : '') + (c && !c.mine ? ' is-claimed' : '') },
            fresh ? h('span', { class: 'new-tag' }, 'New') : null,
            h('div', { class: 'item-top' }, h('span', { class: 'item-title' }, it.title),
              it.price ? h('span', { class: 'price' + (over ? ' is-over' : '') }, over ? `${money(it.price)}, over limit` : money(it.price)) : null),
            it.note ? h('p', { class: 'item-note' }, it.note) : null,
            it.link ? h('a', { class: 'item-link', href: it.link, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${domainOf(it.link)}`) : null,
            claimRow);
        })));
      }
      if (w.likes.length) {
        blocks.push(h('h3', { style: 'margin-top:1.5rem' }, `${name} is into`), h('div', { class: 'chips', style: 'margin-top:.5rem' }, w.likes.map((id) => h('span', { class: 'chip chip-static' }, CATEGORY[id] || id))));
      }
      const sizes = SIZES.filter(([k]) => w.sizes?.[k]);
      const favs = FAVORITES.filter(([k]) => w.favorites?.[k]);
      if (sizes.length || favs.length) {
        blocks.push(h('h3', { style: 'margin-top:1.5rem' }, 'Good to know'),
          h('dl', { class: 'facts' }, [...sizes, ...favs].map(([k, label]) => [h('dt', null, label), h('dd', null, w.sizes?.[k] || w.favorites?.[k])])));
      }
      if (w.avoid) blocks.push(h('h3', { style: 'margin-top:1.5rem' }, 'Please skip'), h('p', { style: 'margin-top:.25rem' }, w.avoid));
      if (w.note) blocks.push(h('h3', { style: 'margin-top:1.5rem' }, `A note from ${name}`), h('p', { style: 'margin-top:.25rem' }, w.note));
      box.replaceChildren(...(blocks.length ? blocks : [h('p', { class: 'empty' }, `${name} hasn’t added anything yet. Check back soon.`)]));
    };
    draw();
    return box;
  }

  function gifteeWishList(g, giftee, pt) {
    const w = giftee.wish;
    // Ideas added since this Santa last looked get a "New" tag.
    const seenKey = `santa:list-seen:${pt.key}:${g.drawnAt}`;
    const lastSeen = store.get(seenKey, null);
    store.set(seenKey, new Date().toISOString());
    const isNew = (it) => lastSeen && it.addedAt && it.addedAt > lastSeen;
    const newCount = w.items.filter(isNew).length;
    const hasAnything = w.items.length || w.likes.length || w.avoid || w.note;
    return h('section', null,
      h('div', { class: 'section-title' }, h('h2', null, `${giftee.name}’s wish list`), w.updatedAt ? h('span', { class: 'small muted' }, `Updated ${when(w.updatedAt)}`) : null),
      newCount ? h('p', { class: 'small', style: 'margin-top:.25rem;color:var(--cranberry);font-weight:600' }, `${giftee.name} added ${plural(newCount, 'new idea', 'new ideas')} since you last looked.`) : null,
      w.items.length ? h('p', { class: 'small muted', style: 'margin-top:.25rem' }, `Tap “I’m getting this” to keep track. ${giftee.name} never sees it.`) : null,
      hasAnything
        ? wishView({
            name: giftee.name, wish: w, budget: g.budget, claims: giftee.claims, isNew,
            onClaim: async (it, claim) => {
              const r = await api('POST', '/me/claim', pt.key, { listOf: giftee.id, itemId: it.id, claim });
              giftee.claims = r.claims;
              return r.claims;
            },
          })
        : h('p', { class: 'empty' }, `${giftee.name} hasn’t added anything yet. Their list will show up here as they add to it, so check back. You can also ask them a question below.`));
  }

  // ---------- everyone's lists (after the exchange)
  function everyoneTab(pt) {
    const { data } = pt;
    const g = data.group;
    const people = data.everyone || [];
    return h('section', null,
      h('div', { style: 'padding-top:1rem' },
        h('h1', null, 'Everyone’s lists'),
        h('p', { class: 'lede', style: 'margin-top:.5rem' }, 'Everyone’s wish lists are open to the group now, so they work as Christmas lists too. Mark what you’re getting so nobody doubles up.'),
        h('p', { class: 'small muted', style: 'margin-top:.5rem' }, 'Nobody sees what’s been claimed on their own list.')),
      h('div', { class: 'people-lists' }, people.map((p) => {
        const claimed = Object.keys(p.claims || {}).length;
        const summary = p.wish.items.length ? `${plural(p.wish.items.length, 'idea', 'ideas')}${claimed ? `, ${claimed} claimed` : ''}` : 'No ideas yet';
        return h('details', { class: 'person-list' },
          h('summary', null, h('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(p.name)),
            h('span', null, h('span', { class: 'person-name' }, p.name), h('span', { class: 'person-meta' }, summary))),
          wishView({
            name: p.name, wish: p.wish, budget: null, claims: p.claims,
            onClaim: async (it, claim) => {
              const r = await api('POST', '/me/claim', pt.key, { listOf: p.id, itemId: it.id, claim });
              p.claims = r.claims;
              return r.claims;
            },
          }));
      })));
  }

  // ---------- sharing a list with anyone
  function shareSection(getKey) {
    const textBtn = h('a', { class: 'btn btn-primary btn-sm', href: '#', 'aria-disabled': 'true' }, 'Text my list');
    const copyBtn = h('button', { type: 'button', class: 'btn btn-outline btn-sm', disabled: true }, 'Copy link');
    let url = '';
    getKey().then((key) => {
      if (!key) return;
      store.set('santa:own-share:' + key, true);
      url = `${origin()}/s/${key}`;
      textBtn.href = smsHref('', `Here’s my wish list: ${url}`);
      textBtn.removeAttribute('aria-disabled');
      copyBtn.disabled = false;
    }).catch(() => {});
    textBtn.addEventListener('click', (e) => {
      if (!url) return e.preventDefault();
      if (DEMO) {
        e.preventDefault();
        toast('On your real site, this opens Messages with your list’s link ready to send.');
      }
    });
    copyBtn.addEventListener('click', async () => toast((await copyText(url)) ? 'The link is copied.' : 'Couldn’t copy on this device.'));
    return h('section', { class: 'panel' },
      h('h3', null, 'Share your list'),
      h('p', { class: 'small muted', style: 'margin-top:.25rem' }, 'You can send it to anyone, like grandparents, coworkers or friends. They can mark what they’re getting so nobody doubles up, and you’ll never see what’s been claimed.'),
      h('div', { class: 'row', style: 'margin-top:.75rem' }, textBtn, copyBtn));
  }

  // ---------- anonymous notes
  function notesThread(pt, to) {
    const { data } = pt;
    const toGiftee = to === 'giftee';
    const messages = toGiftee ? data.withGiftee : data.withSanta;
    const mineBy = toGiftee ? 'santa' : 'giftee';
    const title = toGiftee ? `Ask ${data.giftee.name} something` : 'Notes with your Secret Santa';
    const intro = toGiftee
      ? `${data.giftee.name} won’t see who’s asking. Try sizes, favorite colors, or “what do you already have?”`
      : 'Your Secret Santa can ask you questions here without revealing who they are. You can leave them a hint, too.';
    const thread = h('div', { class: 'thread' }, messages.map((m) =>
      h('div', { class: 'bubble ' + (m.by === mineBy ? 'mine' : 'theirs') }, m.text,
        h('small', null, (m.by === mineBy ? 'You' : toGiftee ? data.giftee.name : 'Your Santa') + ', ' + when(m.at)))));
    const input = h('textarea', { placeholder: toGiftee ? 'What size hoodie do you wear?' : 'Leave your Santa a hint…', maxlength: 500, 'aria-label': 'Your note', rows: 1 });
    const send = h('button', { type: 'button', class: 'btn btn-pine' }, 'Send');
    send.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) return input.focus();
      send.disabled = true;
      try {
        const r = await api('POST', '/me/message', pt.key, { to, text });
        if (toGiftee) data.withGiftee = r.messages;
        else data.withSanta = r.messages;
        renderParticipant(pt);
        toast('Your note was sent anonymously.');
      } catch (err) {
        toast(err.message, { error: true });
        send.disabled = false;
      }
    });
    if (!toGiftee) store.set(seenNotesKey(pt), new Date().toISOString());
    return h('section', null,
      h('div', { class: 'section-title' }, h('h2', null, title)),
      h('p', { class: 'small muted', style: 'margin-top:.25rem' }, intro),
      messages.length ? thread : null,
      h('div', { class: 'compose' }, input, send));
  }

  // ---------- my wish list (editor)
  function wishTab(pt) {
    const { data } = pt;
    const g = data.group;
    const budgetLine = g.budget ? `The spending limit is ${money(g.budget)}.` : 'There’s no spending limit.';
    const themeLine = g.theme ? ` This year’s theme is ${g.theme}.` : '';
    const openLine = g.listsOpen
      ? ' Everyone in the group can see your list now, too. You won’t see what they’ve claimed.'
      : g.listsOpenOn ? ` After the exchange, on ${dayOf(g.listsOpenOn)}, everyone in the group can see it too, so it works as your Christmas list.` : '';
    return h('section', null,
      h('div', { style: 'padding-top:1rem' },
        h('h1', null, g.drawnAt ? 'Your wish list' : `Hi, ${data.me.name}`),
        g.drawnAt ? null : h('p', { class: 'lede', style: 'margin-top:.5rem' }, `${g.organizerName} is organizing ${g.name}. Add a few gift ideas and tap the things you’re into. Once names are drawn, you’ll get a text, and your sealed letter will show up on this same page.`),
        h('p', { class: 'muted', style: 'margin-top:.5rem' }, `Your Secret Santa will see everything here, including anything you add later.${openLine} ${budgetLine}${themeLine} Changes save on their own.`)),
      g.drawnAt && data.withSanta.length ? notesThread(pt, 'santa') : null,
      wishEditor(pt, { budget: g.budget, giver: 'your Santa' }),
      shareSection(async () => data.shareKey || (data.shareKey = (await api('POST', '/me/share', pt.key)).shareKey)),
      g.drawnAt && !data.withSanta.length ? notesThread(pt, 'santa') : null
    );
  }

  /** The editable parts of a wish list, shared by exchange members and standalone lists. */
  function wishEditor(pt, { budget, giver }) {
    const g = { budget };
    const w = pt.draft;
    const changed = () => scheduleSave(pt);

    // ideas
    const itemsBox = h('ul', { class: 'items' });
    const renderItems = () => {
      itemsBox.replaceChildren(...w.items.map((it, i) => {
        if (pt.editingItem === it.id) return h('li', { class: 'item' }, ideaForm(it, (next) => {
          w.items[i] = { ...it, ...next };
          pt.editingItem = null;
          renderItems();
          changed();
        }, () => { pt.editingItem = null; renderItems(); }));
        const over = g.budget && it.price && it.price > g.budget;
        return h('li', { class: 'item' },
          h('div', { class: 'item-top' }, h('span', { class: 'item-title' }, it.title), it.price ? h('span', { class: 'price' + (over ? ' is-over' : '') }, money(it.price)) : null),
          it.note ? h('p', { class: 'item-note' }, it.note) : null,
          it.link ? h('a', { class: 'item-link', href: it.link, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${domainOf(it.link)}`) : null,
          over ? h('p', { class: 'small muted' }, `That’s over the ${money(g.budget)} limit. It’s fine as an idea, but ${giver} may pick something smaller.`) : null,
          h('div', { class: 'item-actions' },
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { pt.editingItem = it.id; renderItems(); } }, 'Edit'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => {
              const removed = w.items.splice(i, 1)[0];
              renderItems();
              changed();
              toast(`You removed “${removed.title}”.`, { action: 'Undo', onAction: () => { w.items.splice(i, 0, removed); renderItems(); changed(); } });
            } }, 'Remove')));
      }));
      if (!w.items.length) itemsBox.replaceChildren(h('li', { class: 'empty' }, `No ideas yet. Add a few things you’d love. Links help ${giver} find the exact one.`));
    };
    renderItems();

    const addBox = h('div', { class: 'panel idea-form' });
    const renderAdd = () => addBox.replaceChildren(
      h('h3', null, 'Add an idea'),
      ideaForm(null, (next) => {
        if (w.items.length >= 40) return toast('That’s the most ideas a list can hold.', { error: true });
        w.items.push({ id: Math.random().toString(36).slice(2, 10), addedAt: new Date().toISOString(), ...next });
        renderItems();
        renderAdd();
        changed();
        toast('The idea is on your list.');
      }));
    renderAdd();

    // interests
    const likeChips = CATEGORIES.map(([id, emoji, label]) => {
      const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(w.likes.includes(id)) }, `${emoji} ${label}`);
      chip.addEventListener('click', () => {
        const on = !w.likes.includes(id);
        w.likes = on ? [...w.likes, id] : w.likes.filter((x) => x !== id);
        chip.setAttribute('aria-pressed', String(on));
        changed();
      });
      return chip;
    });

    const bound = (obj, k, attrs) => h('input', { type: 'text', value: obj[k] || '', ...attrs, oninput: (e) => { obj[k] = e.target.value; changed(); } });
    w.sizes = w.sizes || {};
    w.favorites = w.favorites || {};

    return h('div', null,
      h('div', { class: 'section-title' }, h('h2', null, 'Gift ideas'), h('span', { class: 'small muted' }, w.items.length ? plural(w.items.length, 'idea', 'ideas') : '')),
      itemsBox,
      addBox,
      h('div', { class: 'section-title' }, h('h2', null, 'Things I’m into')),
      h('p', { class: 'small muted', style: 'margin-top:.25rem' }, `Tap all that fit. These help ${giver} when your list runs out.`),
      h('div', { class: 'chips', style: 'margin-top:.75rem' }, likeChips),
      h('div', { class: 'section-title' }, h('h2', null, 'Sizes')),
      h('div', { class: 'field-row', style: 'margin-top:.75rem' }, SIZES.map(([k, label, ph]) => field(label, bound(w.sizes, k, { placeholder: ph, maxlength: 40 })))),
      h('div', { class: 'section-title' }, h('h2', null, 'Favorites')),
      h('div', { class: 'field-row', style: 'margin-top:.75rem' }, FAVORITES.map(([k, label, ph]) => field(label, bound(w.favorites, k, { placeholder: ph, maxlength: 80 })))),
      h('div', { class: 'section-title' }, h('h2', null, 'Anything to skip?')),
      h('textarea', { style: 'margin-top:.75rem', maxlength: 500, 'aria-label': 'Anything to skip', placeholder: 'Allergies, things you already have, no more mugs…', oninput: (e) => { w.avoid = e.target.value; changed(); } }, w.avoid || ''),
      h('div', { class: 'section-title' }, h('h2', null, 'Anything else?')),
      h('textarea', { style: 'margin-top:.75rem', maxlength: 600, 'aria-label': 'Anything else people should know', placeholder: 'I’ve been wanting to get into watercolor…', oninput: (e) => { w.note = e.target.value; changed(); } }, w.note || '')
    );
  }

  function ideaForm(item, onSave, onCancel) {
    const title = h('input', { type: 'text', placeholder: 'Cozy wool socks', maxlength: 140, value: item?.title || '' });
    const url = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', placeholder: 'Paste a link', maxlength: 800, value: item?.link || '' });
    const price = h('input', { type: 'text', inputmode: 'decimal', placeholder: '$18', maxlength: 10, value: item?.price ?? '' });
    const note = h('input', { type: 'text', placeholder: 'Size L, any color but yellow', maxlength: 300, value: item?.note || '' });
    const save = () => {
      if (!title.value.trim()) {
        title.focus();
        return toast('Say what the idea is first.', { error: true });
      }
      let link = url.value.trim();
      if (link && !/^https?:\/\//i.test(link)) link = /\.[a-z]{2,}/i.test(link) && !/\s/.test(link) ? 'https://' + link : '';
      const p = Number(String(price.value).replace(/[^0-9.]/g, ''));
      onSave({ title: title.value.trim(), link, price: p > 0 ? Math.round(p * 100) / 100 : null, note: note.value.trim() });
    };
    title.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), save()));
    return h('div', { class: 'stack', style: '--gap:.75rem;margin-top:.75rem' },
      field('What is it?', title),
      field('Link', url, '(optional)'),
      h('div', { class: 'field-row' }, field('About how much?', price), field('Details', note, '(optional)')),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-pine', onclick: save }, item ? 'Save idea' : 'Add to my list'),
        onCancel ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: onCancel }, 'Cancel') : null));
  }

  // ---------- autosave
  function saveBar(text, state) {
    const bar = document.getElementById('savebar');
    if (!bar) return;
    bar.textContent = text;
    bar.classList.toggle('is-error', state === 'error');
    bar.classList.toggle('is-quiet', state === 'quiet');
  }
  function scheduleSave(pt) {
    pt.dirty = true;
    clearTimeout(pt.saveTimer);
    saveBar('Saving…');
    pt.saveTimer = setTimeout(() => flushSave(pt), 800);
  }
  async function flushSave(pt, leaving = false) {
    clearTimeout(pt.saveTimer);
    if (pt.saving) return (pt.saveTimer = setTimeout(() => flushSave(pt), 500));
    pt.saving = true;
    pt.dirty = false;
    const snapshot = JSON.parse(JSON.stringify(pt.draft));
    try {
      if (leaving && !window.__SANTA_LOCAL_API__) {
        await fetch('/api' + pt.savePath, { method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pt.key }, body: JSON.stringify({ wish: snapshot }) });
      } else {
        const r = await api('PUT', pt.savePath, pt.key, { wish: snapshot });
        pt.data.wish = r.wish;
      }
      if (!pt.dirty) {
        saveBar('Saved');
        setTimeout(() => !pt.dirty && saveBar('Saved', 'quiet'), 1400);
      }
    } catch {
      pt.dirty = true;
      saveBar('Your changes didn’t save, so it’s trying again…', 'error');
      pt.saveTimer = setTimeout(() => flushSave(pt), 4000);
    } finally {
      pt.saving = false;
    }
  }

  // ================================================================ STANDALONE LIST (owner)
  async function viewListOwner(key) {
    loadingView();
    let data;
    try {
      data = await api('GET', '/list', key);
    } catch (err) {
      return errorView(err.message);
    }
    remember({ kind: 'list', key, name: `${data.list.ownerName}’s wish list` });
    store.set('santa:own-share:' + data.shareKey, true);
    const pt = { key, data, draft: JSON.parse(JSON.stringify(data.wish)), savePath: '/list/wish', saveTimer: null, saving: false, dirty: false };
    activePt = pt;
    renderListOwner(pt);
  }

  function renderListOwner(pt) {
    const { data, key } = pt;
    const url = `${origin()}/l/${key}`;
    const fresh = store.get('santa:fresh-list:' + key, false);
    const rename = async () => {
      const input = h('input', { type: 'text', value: data.list.ownerName, maxlength: 40 });
      const ok = await dialog('Your name', [field('Shown at the top of your list', input)], [{ label: 'Cancel', value: false, cls: 'btn btn-ghost' }, { label: 'Save', value: true, cls: 'btn btn-pine' }]);
      if (!ok) return;
      try {
        const r = await api('PATCH', '/list', key, { ownerName: input.value });
        data.list = r.list;
        remember({ kind: 'list', key, name: `${r.list.ownerName}’s wish list` });
        renderListOwner(pt);
      } catch (err) {
        toast(err.message, { error: true });
      }
    };
    const remove = async () => {
      const ok = await confirmBox('Delete your list?', 'Your list and its share link stop working right away. This can’t be undone.', 'Delete list', 'btn btn-danger');
      if (!ok) return;
      try {
        await api('DELETE', '/list', key);
        store.set('santa:saved', store.get('santa:saved', []).filter((e) => e.key !== key));
        store.set('santa:flash', 'Your list is deleted.');
        navigate('/');
      } catch (err) {
        toast(err.message, { error: true });
      }
    };
    $app().replaceChildren(
      topbar('Wish list'),
      h('main', { class: 'wrap' },
        h('section', { style: 'padding-top:1rem' },
          h('h1', null, `${data.list.ownerName}’s wish list`),
          h('p', { class: 'muted', style: 'margin-top:.5rem' }, 'Add ideas, then share the link. People can mark what they’re getting so nobody doubles up, and you’ll never see what’s been claimed. Changes save on their own.'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', style: 'padding-left:0', onclick: rename }, 'Change name')),
        fresh
          ? h('section', { class: 'panel panel-dark stack' },
              h('h3', null, 'Save this page'),
              h('p', { class: 'muted' }, 'This link is how you get back in to edit your list. Bookmark it, or copy it somewhere safe. The share link below is the one to send people.'),
              h('div', { class: 'row' },
                h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: async () => toast((await copyText(url)) ? 'Your edit link is copied.' : 'Couldn’t copy. Copy it from the address bar.') }, 'Copy edit link'),
                h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { store.set('santa:fresh-list:' + key, false); renderListOwner(pt); } }, 'Done')))
          : null,
        shareSection(async () => data.shareKey),
        wishEditor(pt, { budget: null, giver: 'people' }),
        h('section', { class: 'panel', style: 'margin-top:2rem' },
          h('h3', null, 'Delete your list'),
          h('p', { class: 'small muted', style: 'margin-top:.25rem' }, 'Lists are deleted automatically after a year with no visits. You can delete yours now.'),
          h('button', { type: 'button', class: 'btn btn-danger btn-sm', style: 'margin-top:.75rem', onclick: remove }, 'Delete this list'))),
      h('footer', { class: 'foot' }, 'Bookmark this page. It’s how you edit your list. ', link('/privacy', 'Privacy')),
      h('div', { class: 'savebar is-quiet', id: 'savebar' }, 'Saved')
    );
  }

  // ================================================================ SHARED LIST (anyone with the link)
  async function viewShared(key) {
    loadingView();
    let data;
    try {
      data = await api('GET', '/shared', key, undefined, { 'x-claimer': deviceClaimer() });
    } catch (err) {
      return errorView(err.message);
    }
    const own = store.get('santa:own-share:' + key, false);
    if (!own) remember({ kind: 'shared', key, name: `${data.ownerName}’s wish list` });
    $app().replaceChildren(
      topbar(data.groupName || 'Wish list'),
      h('main', { class: 'wrap' },
        h('section', { style: 'padding-top:1rem' },
          h('h1', null, `${data.ownerName}’s wish list`),
          own
            ? h('p', { class: 'panel', style: 'margin-top:1rem' }, 'This is your own list, so anything people have claimed is hidden from you. This is the link to send people.')
            : h('p', { class: 'lede', style: 'margin-top:.5rem' }, `Getting something for ${data.ownerName}? Tap “I’m getting this” so nobody doubles up. ${data.ownerName} won’t see it.`)),
        own
          ? wishView({ name: data.ownerName, wish: data.wish, budget: null, claims: {} })
          : wishView({
              name: data.ownerName, wish: data.wish, budget: null, claims: data.claims,
              onClaim: async (it, claim) => (await api('POST', '/shared/claim', key, { itemId: it.id, claim }, { 'x-claimer': deviceClaimer() })).claims,
            })),
      h('footer', { class: 'foot' }, 'You can ', link('/', 'make your own list'), ' for free. ', link('/privacy', 'Privacy'))
    );
  }

  // ================================================================ PRIVACY PAGE
  function viewPrivacy() {
    const section = (title, ...paras) => h('section', { style: 'margin-top:2rem' }, h('h2', null, title), paras.map((t) => h('p', { style: 'margin-top:.5rem' }, t)));
    $app().replaceChildren(
      topbar(),
      h('main', { class: 'wrap', style: 'max-width:34rem' },
        h('h1', { style: 'padding-top:1rem' }, 'Privacy'),
        h('p', { class: 'lede', style: 'margin-top:.75rem' }, 'This site keeps only what an exchange or a wish list needs, and lets you delete it anytime.'),
        section('What’s stored',
          'For an exchange, the site stores its name, spending limit, day and place, along with each person’s first name and mobile number as the organizer typed them. For everyone, it stores the wish lists, interests, sizes and notes people add themselves, anonymous notes between a Santa and their person, which ideas have been claimed, and when each page was last opened.'),
        section('Who can see what',
          'The organizer sees names, numbers, and whether each person has started a wish list or opened their letter. The organizer never sees who drew whom.',
          'During the exchange, each person sees only their own match and that person’s wish list. Anonymous notes never show who the Santa is.',
          'The day after the exchange day, everyone in the exchange can see each other’s wish lists. Organizers can also open them sooner.',
          'Anyone with a list’s share link can see that list and mark ideas as claimed. Nobody ever sees what’s been claimed on their own list, and nobody sees who claimed what.',
          'Anyone with a private link can open that page, so private links shouldn’t be forwarded.'),
        section('Texts',
          'This site never sends texts on its own. The organizer sends each one from their own phone.'),
        section('Nothing is sold',
          'Nothing is sold or shared, and there are no ads or trackers. Visitor addresses are never stored. A scrambled fingerprint is kept for one day to stop people from creating hundreds of exchanges or lists.'),
        section('Deleting',
          'Phone numbers are erased 30 days after the exchange day, or 120 days after the exchange was created if no day was set. Exchanges and wish lists are deleted after a year with no visits.',
          'Organizers can delete an exchange anytime with Delete this exchange at the bottom of the organizer page, and list owners can delete their own list. That erases everything right away.',
          SITE.contact ? `Questions, or want something removed? Email ${SITE.contact}.` : 'Want something removed sooner? Ask your organizer to delete the exchange, or delete your own list.'),
        h('p', { style: 'margin-top:2rem' }, link('/', 'Back to the start page', 'btn btn-outline'))
      ),
      h('footer', { class: 'foot' }, 'Secret Santa')
    );
  }

  // ================================================================ boot
  function start() {
    const path = currentPath();
    if (/^\/privacy\/?$/.test(path)) return viewPrivacy();
    const m = /^\/(o|p|l|s)\/([A-Za-z0-9]{10,40})\/?$/.exec(path);
    if (m && m[1] === 'o') return viewOrganizer(m[2]);
    if (m && m[1] === 'p') return viewParticipant(m[2]);
    if (m && m[1] === 'l') return viewListOwner(m[2]);
    if (m && m[1] === 's') return viewShared(m[2]);
    return viewLanding();
  }

  window.SantaApp = { start, navigate };
  if (!DEMO) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})();
