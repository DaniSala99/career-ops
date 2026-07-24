/**
 * Deterministic, zero-LLM mapping from a form field's label/name/type to a
 * known value — applicant-profile data, the candidate's name/email, or a
 * compiled CV/cover-letter PDF for this application. Never invents a value:
 * a field with no confident match is left unmapped and flagged for the
 * user to complete manually in the review step (same "never fabricate"
 * philosophy as D8's document tailoring, applied here to form answers).
 *
 * Deliberately does NOT attempt to map select/radio/checkbox fields — a
 * wrong guess there (e.g. the wrong option in a "years of experience"
 * dropdown) writes bad data into a real application with no easy undo,
 * a materially worse failure mode than a blank text field the user notices
 * immediately in the review screenshot. Every select/radio/checkbox is
 * always reported as needing manual attention.
 */

const KEYWORD_MAP = [
  { test: /\bemail\b/i, source: 'email' },
  { test: /\b(phone|tel(ephone)?|telefono|cellulare|mobile)\b/i, source: 'phone' },
  { test: /\b(first\s*name|nome)\b/i, source: 'firstName' },
  { test: /\b(last\s*name|surname|cognome)\b/i, source: 'lastName' },
  { test: /\blinkedin\b/i, source: 'linkedinUrl' },
  { test: /\bgithub\b/i, source: 'githubUrl' },
  { test: /\b(portfolio|personal\s*(site|website)|website)\b/i, source: 'portfolioUrl' },
  { test: /\b(location|city|città|indirizzo)\b/i, source: 'location' },
  { test: /\b(notice\s*period|preavviso)\b/i, source: 'noticePeriodDays' },
  { test: /\b(work\s*authorization|sponsorship|visa|permesso\s*di\s*soggiorno)\b/i, source: 'workAuthorization' },
];

const RESUME_RE = /\b(resume|r[ée]sum[ée]|\bcv\b)\b/i;
const COVER_LETTER_RE = /\bcover\s*letter\b/i;

function fieldSearchText(field) {
  return [field.label, field.name, field.placeholder].filter(Boolean).join(' ');
}

/**
 * @param {Array<{index:number, tag:string, type?:string, name?:string, id?:string, label?:string, placeholder?:string, required?:boolean}>} fields
 * @param {{email: string, name: string}} user
 * @param {{phone?, linkedinUrl?, githubUrl?, portfolioUrl?, location?, workAuthorization?, noticePeriodDays?, customAnswers: Array<{questionPattern:string, answer:string}>}} profile
 * @param {{cvPdfPath?: string|null, coverLetterPdfPath?: string|null}} attachments - absolute filesystem paths, or null if not compiled for this application
 * @returns {Array<{index:number, label:string, tag:string, type?:string, action: 'fill'|'file'|'skip', value?: string, filePath?: string, reason?: string}>}
 */
export function mapFieldsToActions(fields, user, profile, attachments) {
  const [firstName, ...rest] = (user.name || '').trim().split(/\s+/);
  const lastName = rest.join(' ');
  const knownValues = {
    email: user.email,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    phone: profile.phone,
    linkedinUrl: profile.linkedinUrl,
    githubUrl: profile.githubUrl,
    portfolioUrl: profile.portfolioUrl,
    location: profile.location,
    workAuthorization: profile.workAuthorization,
    noticePeriodDays: profile.noticePeriodDays != null ? String(profile.noticePeriodDays) : undefined,
  };

  return fields.map((field) => {
    const label = field.label || field.placeholder || field.name || `field #${field.index}`;

    if (field.tag === 'select' || field.type === 'radio' || field.type === 'checkbox') {
      return { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: 'select/radio/checkbox — never auto-selected, review and choose manually' };
    }

    if (field.type === 'file') {
      const text = fieldSearchText(field);
      if (RESUME_RE.test(text)) {
        return attachments.cvPdfPath
          ? { index: field.index, label, tag: field.tag, type: field.type, action: 'file', filePath: attachments.cvPdfPath }
          : { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: 'no compiled CV PDF for this application yet — tailor and compile the CV first' };
      }
      if (COVER_LETTER_RE.test(text)) {
        return attachments.coverLetterPdfPath
          ? { index: field.index, label, tag: field.tag, type: field.type, action: 'file', filePath: attachments.coverLetterPdfPath }
          : { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: 'no compiled cover letter PDF for this application yet — tailor and compile it first' };
      }
      return { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: 'unrecognized file field — attach manually' };
    }

    const text = fieldSearchText(field);
    const keywordMatch = KEYWORD_MAP.find((k) => k.test.test(text));
    if (keywordMatch) {
      const value = knownValues[keywordMatch.source];
      if (value) {
        return { index: field.index, label, tag: field.tag, type: field.type, action: 'fill', value };
      }
      return { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: `recognized as "${keywordMatch.source}" but not set in your applicant profile — add it in Impostazioni` };
    }

    const customMatch = (profile.customAnswers || []).find((c) => text.toLowerCase().includes(c.questionPattern.toLowerCase()));
    if (customMatch) {
      return { index: field.index, label, tag: field.tag, type: field.type, action: 'fill', value: customMatch.answer };
    }

    return { index: field.index, label, tag: field.tag, type: field.type, action: 'skip', reason: 'no matching profile field or standing answer — needs a manual answer' };
  });
}
