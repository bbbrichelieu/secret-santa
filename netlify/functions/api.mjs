// Netlify Function: every request to /api/* lands here.
// The real logic lives in lib/core.mjs; this file just connects it to
// Netlify Blobs (the free built-in database) and to the web request.
import { getStore } from '@netlify/blobs';
import { handleApi } from '../../lib/core.mjs';

function blobStore() {
  const blobs = getStore({ name: 'secret-santa', consistency: 'strong' });
  return {
    get: (key) => blobs.get(key, { type: 'json' }),
    set: (key, value) => blobs.setJSON(key, value),
    del: (key) => blobs.delete(key),
    list: async (prefix) => (await blobs.list({ prefix })).blobs.map((b) => b.key),
  };
}

export default async (req) => {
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
  const { status, data } = await handleApi({ method: req.method, path, token, body }, blobStore());
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
};

export const config = { path: '/api/*' };
