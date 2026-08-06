import { getApplicationWithJob } from '../applications/repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { checkNoFabrication } from '../tailor/guardrail.mjs';
import { getDecryptedApolloKey, saveContactLookup } from './repo.mjs';
import { lookupContact } from './apollo-client.mjs';
import { buildContactDraftPrompt } from './contact-draft-prompt.mjs';
import { getCanonicalDocument, CanonicalDocumentNotFoundError } from '../tailor/documents-repo.mjs';

export class ApplicationNotFoundError extends Error {
  constructor() {
    super('application not found');
    this.name = 'ApplicationNotFoundError';
  }
}

/**
 * Orchestrates the whole "Trova contatto" action: Apollo lookup, then (only
 * for a verified email) an LLM drafting pass grounded in this application's
 * own evaluation report, guardrail-checked before being persisted. Never
 * persists a failed lookup — only a row when Apollo actually found someone.
 */
export async function findContactForApplication(userId, applicationId) {
  const row = await getApplicationWithJob(userId, applicationId);
  if (!row) throw new ApplicationNotFoundError();
  const { application, job } = row;

  const apiKey = await getDecryptedApolloKey(userId);
  if (!apiKey) return { found: false, reason: 'no_apollo_key' };

  const { contact, reason } = await lookupContact({ company: job.company, apiKey });
  if (!contact) return { found: false, reason };

  let drafts = null;
  if (contact.emailVerified) {
    const evaluation = await getEvaluationByUserAndJob(userId, job.id);
    if (!evaluation?.reportMarkdown) {
      drafts = null;
    } else {
      const prompt = buildContactDraftPrompt({
        contact, company: job.company, role: job.title,
        jdText: job.descriptionRaw ?? '', evaluationReportMarkdown: evaluation.reportMarkdown,
      });
      // A callModel failure (invalid BYOK key, provider quota, network blip)
      // must not lose an already-found, credit-consuming Apollo contact —
      // degrade to drafts: null (still persisted and returned by
      // saveContactLookup below) instead of throwing out of the whole
      // function. Same reasoning as the JSON.parse guard further down, just
      // applied to the call that's actually more likely to fail.
      let result = null;
      try {
        result = await callModel({ userId, systemPrompt: prompt.systemPrompt, userMessage: prompt.userMessage, tier: 'economy' });
      } catch {
        result = null;
      }

      // Guardrail source: the canonical CV, NOT the evaluation report — the
      // report's own prose (e.g. "Gaps: ... Quicksight — listed as
      // preferred, not required...") would make plain text-presence
      // matching wrongly classify a gap skill as existing/supportedByResume
      // just because the word appears in a "this is missing" sentence,
      // voiding the guardrail for exactly the highest-risk skills. Same
      // pattern as run-cover-letter-tailor.mjs's guardrail source — degrades
      // gracefully when no CV has been uploaded yet, or the canonical CV is
      // a PDF-as-is with no extractable text (content: null). The
      // evaluation report itself stays the only source of prose material
      // for the drafts (buildContactDraftPrompt above) — only the
      // guardrail's skill-gap classification input changes here.
      let gapSkills = [];
      try {
        const canonicalCv = await getCanonicalDocument(userId, 'cv');
        if (canonicalCv.content) {
          const jdSkills = extractJdSkills(job.descriptionRaw ?? '');
          gapSkills = classifySkillGaps(jdSkills, canonicalCv.content).gap;
        }
      } catch (err) {
        if (!(err instanceof CanonicalDocumentNotFoundError)) throw err;
      }

      // A parse failure here must not lose an already-found, credit-
      // consuming Apollo contact — degrade to drafts: null (still persisted
      // and returned by saveContactLookup below) instead of throwing out of
      // the whole function. Same code-fence-stripping convention as
      // run-cv-tailor.mjs/run-cover-letter-tailor.mjs's parsePatches.
      let parsed = null;
      try {
        const cleaned = result.text.trim().replace(/^```(?:json)?\n?/i, '').replace(/```\s*$/, '').trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = null;
      }
      // result is null when callModel itself failed above — parsed stays
      // null in that case too (result.text would throw inside the try, which
      // the catch above already swallows), so drafts correctly falls through
      // to null either way.

      if (parsed) {
        const combined = `${parsed.linkedinMessage}\n${parsed.emailSubject}\n${parsed.emailBody}`;
        const guard = checkNoFabrication(combined, gapSkills);
        drafts = guard.ok ? parsed : null;
      } else {
        drafts = null;
      }
    }
  }

  const saved = await saveContactLookup(userId, applicationId, {
    name: contact.name,
    title: contact.title,
    email: contact.email,
    emailVerified: contact.emailVerified,
    linkedinUrl: contact.linkedinUrl,
    source: 'apollo',
    draftLinkedinMessage: drafts?.linkedinMessage ?? null,
    draftEmailSubject: drafts?.emailSubject ?? null,
    draftEmailBody: drafts?.emailBody ?? null,
  });

  return { found: true, contact: saved, drafts };
}
