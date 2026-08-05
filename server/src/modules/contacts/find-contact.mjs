import { getApplicationWithJob } from '../applications/repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { checkNoFabrication } from '../tailor/guardrail.mjs';
import { getDecryptedApolloKey, saveContactLookup } from './repo.mjs';
import { lookupContact } from './apollo-client.mjs';
import { buildContactDraftPrompt } from './contact-draft-prompt.mjs';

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
      const result = await callModel({ userId, systemPrompt: prompt.systemPrompt, userMessage: prompt.userMessage, tier: 'economy' });
      const parsed = JSON.parse(result.text);

      const jdSkills = extractJdSkills(job.descriptionRaw ?? '');
      const gapSkills = classifySkillGaps(jdSkills, evaluation.reportMarkdown).gap;
      const combined = `${parsed.linkedinMessage}\n${parsed.emailSubject}\n${parsed.emailBody}`;
      const guard = checkNoFabrication(combined, gapSkills);
      drafts = guard.ok ? parsed : null;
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
