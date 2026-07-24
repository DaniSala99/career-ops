import { randomUUID } from 'node:crypto';
import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getApplyAnalysis } from '../apply-analysis/repo.mjs';
import { getUser } from '../settings/repo.mjs';
import { getApplicantProfile } from '../applicant-profile/repo.mjs';
import { createDocument } from '../tailor/documents-repo.mjs';
import { saveFile } from '../../lib/file-storage.mjs';
import { openAndInspectApplicationForm } from './field-inspector.mjs';
import { mapFieldsToActions } from './field-mapper.mjs';
import { getLatestPdfPath } from './attachments-repo.mjs';
import { ApplicationNotFoundError } from '../tailor/errors.mjs';

export class NotAutoClassifiedError extends Error {
  constructor(mode) {
    super(mode
      ? `this application's form was classified "${mode}", not "auto" — one-click prep only runs for forms confirmed simple enough (POST /apply-analysis/:jobId to re-check)`
      : 'this job has not been analyzed yet — POST /apply-analysis/:jobId first');
    this.name = 'NotAutoClassifiedError';
  }
}

export class FormInspectionError extends Error {
  constructor(reason) {
    super(`could not open/inspect the real application form: ${reason}`);
    this.name = 'FormInspectionError';
  }
}

/**
 * Fase 7, scoped deliberately to "compile + preview, never submit" (see
 * server/DECISIONS.md D9): fills in the REAL application form for a job
 * already classified 'auto' by Fase 5 (modules/apply-analysis) with only
 * values the user has explicitly provided (applicant profile, standing
 * answers, compiled CV/cover-letter PDFs) — never invents an answer for an
 * unmapped field, never touches select/radio/checkbox, and never clicks
 * anything resembling a submit control. Produces a full-page screenshot for
 * human review; the actual submission stays a manual, deliberate action the
 * user takes themselves on the real site.
 */
export async function prepareApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const analysis = await getApplyAnalysis(job.id);
  if (!analysis || analysis.mode !== 'auto') {
    throw new NotAutoClassifiedError(analysis?.mode);
  }

  const [user, profile, cvPdfPath, coverLetterPdfPath] = await Promise.all([
    getUser(userId),
    getApplicantProfile(userId),
    getLatestPdfPath(userId, applicationId, 'cv'),
    getLatestPdfPath(userId, applicationId, 'cover_letter'),
  ]);

  const inspection = await openAndInspectApplicationForm(job.url);
  if (!inspection.ok) {
    throw new FormInspectionError(inspection.reason);
  }

  const { page, context, fields } = inspection;
  try {
    const actions = mapFieldsToActions(fields, user, profile, { cvPdfPath, coverLetterPdfPath });

    const locators = page.locator('input, textarea, select');
    for (const action of actions) {
      if (action.action === 'skip') continue;
      const locator = locators.nth(action.index);
      try {
        if (action.action === 'file') {
          await locator.setInputFiles(action.filePath);
        } else {
          await locator.fill(action.value);
        }
      } catch (err) {
        // A single field failing to accept a value (hidden by JS, a custom
        // widget masquerading as a plain input, etc.) must not abort the
        // whole preview — downgrade to skip and say why, same "degrade,
        // never silently fail" rule as Fase 5's classifier.
        action.action = 'skip';
        action.reason = `could not fill this field: ${err.message.split('\n')[0]}`;
      }
    }

    const screenshotBuffer = await page.screenshot({ fullPage: true });
    const docId = randomUUID();
    const storageRelPath = `${userId}/${applicationId}/${docId}.png`;
    await saveFile(storageRelPath, screenshotBuffer);

    const report = {
      formUrl: page.url(),
      fields: actions,
      filledCount: actions.filter((a) => a.action !== 'skip').length,
      skippedCount: actions.filter((a) => a.action === 'skip').length,
    };

    const document = await createDocument(userId, {
      id: docId,
      applicationId,
      kind: 'apply_preview',
      format: 'png',
      content: JSON.stringify(report),
      fileUrl: storageRelPath,
    });

    return { document, report };
  } finally {
    await context.close().catch(() => {});
  }
}
