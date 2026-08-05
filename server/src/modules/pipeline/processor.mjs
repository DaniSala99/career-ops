import { runScan } from '../scan/run-scan.mjs';
import { runReverseAtsScan } from '../scan/run-scan-ats-full.mjs';
import { runDailyPipelineForUser } from './run-user-pipeline.mjs';
import { ingestGmailReplies } from '../gmail/ingest.mjs';

/**
 * BullMQ job processor for the `daily-pipeline` queue — dispatches by job
 * name. All scheduled job types land here (see queue.mjs).
 *
 * @param {import('bullmq').Job} job
 */
export default async function processPipelineJob(job) {
  switch (job.name) {
    case 'global-scan':
      return runScan();
    case 'global-scan-reverse-ats':
      return runReverseAtsScan();
    case 'user-evaluate':
      return runDailyPipelineForUser(job.data.userId);
    case 'gmail-ingest':
      return ingestGmailReplies(job.data.userId);
    default:
      throw new Error(`unknown job name: ${job.name}`);
  }
}
