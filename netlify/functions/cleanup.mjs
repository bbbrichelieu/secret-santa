// Scheduled Function: once a day, delete exchanges that are past their
// delete date (30 days after the exchange day), plus old visitor counts.
// Netlify runs this only for the live (published) site.
import { cleanupExpired } from '../../lib/core.mjs';
import { blobStore } from '../../lib/blob-store.mjs';

export default async () => {
  const result = await cleanupExpired(blobStore('secret-santa'));
  console.log(`Cleanup: deleted ${result.deleted} expired exchanges and ${result.rates} old visitor counts.`);
};

// Every day at 10:17 UTC (2:17 AM Pacific).
export const config = { schedule: '17 10 * * *' };
