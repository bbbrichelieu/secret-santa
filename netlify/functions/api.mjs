// Netlify Function: every request to /api/* lands here.
// The real logic lives in lib/core.mjs; this file connects it to
// Netlify Blobs (the free built-in database) and to the web request.
import { handleApi } from '../../lib/core.mjs';
import { blobStore, storeNameFor } from '../../lib/blob-store.mjs';

export default async (req, context) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  let body = null;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      body = await req.json();
    } catch {
      body = {};
    }
  }
  const store = blobStore(storeNameFor(context?.deploy?.context));
  const claimer = req.headers.get('x-claimer') || '';
  const { status, data } = await handleApi({ method: req.method, path, token, body, clientIp: context?.ip || '', claimer }, store);
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
};

export const config = { path: '/api/*' };
