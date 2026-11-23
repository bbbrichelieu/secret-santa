// (Replacements use functions so the "$" in the code isn't treated as a pattern.)
// Builds demo/dist/index.html: the whole site in one file, running on a
// pretend family, for previewing before deploying.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const read = (p) => readFile(new URL(p, root), 'utf8');

const bundle = await build({ entryPoints: [new URL('demo/entry.mjs', root).pathname], bundle: true, format: 'iife', write: false, minify: true, target: 'es2020' });
const demoJs = bundle.outputFiles[0].text;
const appJs = await read('public/app.js');
const css = await read('public/styles.css');
const favicon = await read('public/favicon.svg');
let html = await read('public/index.html');

const demoCss = `
.demo-bar{display:flex;flex-wrap:wrap;gap:.375rem;align-items:center;justify-content:center;padding:.5rem .75rem;background:var(--pine-deep);color:#C9D3C4;font-size:.8125rem}
.demo-bar span{margin-right:.25rem}
.demo-bar button{min-height:32px;padding:.25rem .75rem;border-radius:999px;border:1px solid #4F6B5B;background:transparent;color:var(--card);font-weight:600;font-size:.8125rem;cursor:pointer}
.demo-bar button[aria-pressed=true]{background:var(--card);color:var(--pine-deep);border-color:var(--card)}`;

const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
html = html
  .replace('<link rel="icon" href="/favicon.svg" type="image/svg+xml">', () => `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(favicon.trim())}">`)
  .replace('<link rel="stylesheet" href="/styles.css">', () => `<style>${css}${demoCss}</style>`)
  .replace('<meta name="referrer" content="no-referrer">\n', '')
  .replace('<title>Secret Santa</title>', '<title>Secret Santa preview</title>')
  .replace('<script src="/app.js"></script>', () => `<script>${safe(demoJs)}</script>\n<script>${safe(appJs)}</script>`);

await mkdir(new URL('demo/dist/', root), { recursive: true });
await writeFile(new URL('demo/dist/index.html', root), html);
console.log('Built demo/dist/index.html', Math.round(html.length / 1024) + ' KB');
