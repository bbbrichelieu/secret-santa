// Connects the app's tiny key-value interface to Netlify Blobs.
// Previews and test branches get their own store, so trying things out
// never touches the real exchanges.
import { getStore } from '@netlify/blobs';

export function storeNameFor(deployContext) {
  return !deployContext || deployContext === 'production' ? 'secret-santa' : 'secret-santa-preview';
}

export function blobStore(name) {
  const blobs = getStore({ name, consistency: 'strong' });
  return {
    get: (key) => blobs.get(key, { type: 'json' }),
    set: (key, value) => blobs.setJSON(key, value),
    del: (key) => blobs.delete(key),
    list: async (prefix) => (await blobs.list({ prefix })).blobs.map((b) => b.key),
  };
}
