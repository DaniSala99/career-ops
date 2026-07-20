import { runScan } from './run-scan.mjs';

/**
 * POST /scan — run one scan pass over the shared tracked-companies list.
 * No auth/rate-limit guard yet (Fase 1 scaffold, manual testing only) — this
 * hits real external ATS APIs, so don't wire this into a public route or a
 * tight polling loop before Fase 2's scheduler + rate limiting land.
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
}
