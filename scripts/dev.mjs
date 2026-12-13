// Local preview: `npm run dev`, then open http://localhost:8888
// Serves the site and the API the same way Netlify does, with a local database
// saved in .data/ (nothing leaves your computer).
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobsServer } from '@netlify/blobs/server';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, 'public');
const dataDir = join(root, '.data');
await mkdir(dataDir, { recursive: true });

const token = 'local-dev';
const blobs = new BlobsServer({ directory: dataDir, port: 0, token });
const { port: blobsPort } = await blobs.start();
const blobsURL = `http://localhost:${blobsPort}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(
  JSON.stringify({ edgeURL: blobsURL, uncachedEdgeURL: blobsURL, token, siteID: 'local' })
).toString('base64');
const { default: api } = await import('../netlify/functions/api.mjs');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain' };
const PORT = Number(process.env.PORT || 8888);

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const context = { ip: req.socket.remoteAddress, deploy: { context: 'dev' } };
      const response = await api(new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), context);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }
    let file = url.pathname;
    if (file === '/' || file === '/privacy' || /^\/(o|p|l|s)\//.test(file)) file = '/index.html';
    const full = normalize(join(publicDir, file));
    if (!full.startsWith(publicDir)) throw new Error('bad path');
    const body = await readFile(full);
    res.writeHead(200, { 'content-type': types[extname(full)] || 'application/octet-stream', 'referrer-policy': 'no-referrer' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}).listen(PORT, () => console.log(`Secret Santa running at http://localhost:${PORT}`));
