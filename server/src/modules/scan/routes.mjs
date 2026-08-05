import { runScan } from './run-scan.mjs';
import { runReverseAtsScan } from './run-scan-ats-full.mjs';

/**
 * POST /scan — run one scan pass over the shared tracked-companies list.
 * POST /reverse-ats — walk Greenhouse/Lever/Ashby/Workday's public company
 *   directories (run-scan-ats-full.mjs), same shared jobs table. Optional
 *   query params: providers (comma-separated subset, default all four),
 *   limit (per-provider company cap, default unlimited — the scheduled job
 *   never passes this), sinceDays (default config.pipeline.reverseAtsScanSinceDays).
 * No auth/rate-limit guard yet (Fase 1 scaffold, manual testing only) — both
 * hit real external ATS APIs, so don't wire either into a public route or a
 * tight polling loop before real rate limiting lands.
 */
export default async function scanRoutes(app) {
  app.post('/', async (_request, reply) => {
    try {
      const summary = await runScan();
      reply.code(summary.entriesFailed > 0 && summary.entriesFailed === summary.entriesScanned ? 502 : 200);
      return summary;
    } catch (err) {
      // Per-entry provider failures are collected in summary.errors and never
      // throw — reaching here means something broke outside that loop (e.g.
      // the DB write). Don't leak raw driver/query errors to the client.
      app.log.error({ err }, 'scan failed');
      reply.code(500);
      return { error: 'scan failed' };
    }
  });

  app.post('/reverse-ats', async (request, reply) => {
    const { providers, limit, sinceDays } = request.query;
    try {
      const summary = await runReverseAtsScan({
        providers: providers ? String(providers).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        limit: limit ? Number(limit) : undefined,
        sinceDays: sinceDays ? Number(sinceDays) : undefined,
      });
      reply.code(200);
      return summary;
    } catch (err) {
      app.log.error({ err }, 'reverse ATS scan failed');
      reply.code(500);
      return { error: 'reverse ATS scan failed' };
    }
  });
}
