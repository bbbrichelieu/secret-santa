// Secret Santa draw: give every person exactly one person to shop for.
// Rules: nobody draws themselves, nobody draws someone they're blocked from
// (blocks work both ways), and when possible nobody gets a mutual pair
// (A has B while B has A), because that makes it easy to guess.

export class DrawError extends Error {}

export function cryptoRandom() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
}

function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * @param {string[]} ids person ids
 * @param {Array<[string,string]>} rules pairs who must not draw each other
 * @param {() => number} rng random number in [0, 1)
 * @returns {Record<string,string>} giverId -> receiverId
 */
export function drawNames(ids, rules = [], rng = cryptoRandom) {
  if (ids.length < 3) throw new DrawError('Add at least 3 people before drawing names.');

  const blocked = new Set();
  for (const [a, b] of rules) {
    blocked.add(`${a}>${b}`);
    blocked.add(`${b}>${a}`);
  }
  const allowed = (giver, receiver) => giver !== receiver && !blocked.has(`${giver}>${receiver}`);

  for (const avoidMutual of [true, false]) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const result = search(ids, allowed, avoidMutual, rng);
      if (result) return result;
    }
  }
  throw new DrawError(
    "These rules leave someone with nobody to draw. Remove a rule or add another person, then draw again."
  );
}

function search(ids, allowed, avoidMutual, rng) {
  // Most-constrained givers first, random tie-break, so the search finishes fast.
  const options = new Map(ids.map((g) => [g, shuffle(ids.filter((r) => allowed(g, r)), rng)]));
  if ([...options.values()].some((o) => o.length === 0)) return null;
  const givers = shuffle(ids, rng).sort((a, b) => options.get(a).length - options.get(b).length);

  const assignment = {};
  const taken = new Set();
  let steps = 0;
  const LIMIT = 200000;

  function place(i) {
    if (i === givers.length) return true;
    if (++steps > LIMIT) return false;
    const giver = givers[i];
    for (const receiver of options.get(giver)) {
      if (taken.has(receiver)) continue;
      if (avoidMutual && assignment[receiver] === giver) continue;
      assignment[giver] = receiver;
      taken.add(receiver);
      if (place(i + 1)) return true;
      delete assignment[giver];
      taken.delete(receiver);
    }
    return false;
  }

  return place(0) ? { ...assignment } : null;
}
