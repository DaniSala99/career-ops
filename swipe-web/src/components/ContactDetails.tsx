import { useState } from 'react';
import type { ContactLookup } from '../lib/types';

interface Props {
  contact: ContactLookup;
}

/**
 * Result viewer for "Trova contatto" (Apollo) — shows the found contact and,
 * when a verified email produced them, both outreach drafts side by side,
 * never one instead of the other (docs/superpowers/specs/
 * 2026-08-05-apollo-contacto-integration-design.md). Extracted from the
 * former standalone ContactModal (a modal stacked on top of the chat modal)
 * into a plain inline component when the Tracker redesign consolidated
 * per-application actions into the chat panel itself (docs/superpowers/
 * specs/2026-08-07-tracker-tabs-redesign-design.md) — same content, no
 * `modal-overlay`/`onClose` of its own since it now renders inline.
 */
export function ContactDetails({ contact }: Props) {
  const [copiedField, setCopiedField] = useState<string | null>(null);

  async function copy(field: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1500);
  }

  return (
    <div className="contact-details">
      <p className="cover-letter-form-hint">
        {contact.name ?? 'Contatto'} — {contact.title ?? 'ruolo non specificato'}
        {contact.emailVerified ? ' — email verificata (Apollo)' : ' — nessuna email verificata'}
      </p>
      {contact.email && (
        <label className="cover-letter-field">
          Email
          <div className="apply-email-copy-row">
            <span>{contact.email}</span>
            <button type="button" className="link-btn" onClick={() => copy('contact-email', contact.email!)}>
              {copiedField === 'contact-email' ? 'Copiato ✓' : 'Copia'}
            </button>
          </div>
        </label>
      )}
      {contact.linkedinUrl && (
        <p className="cover-letter-form-hint">
          LinkedIn: <a href={contact.linkedinUrl} target="_blank" rel="noreferrer">{contact.linkedinUrl}</a>
        </p>
      )}
      {contact.draftLinkedinMessage && (
        <label className="cover-letter-field">
          Messaggio LinkedIn
          <div className="apply-email-copy-row">
            <span>{contact.draftLinkedinMessage}</span>
            <button type="button" className="link-btn" onClick={() => copy('linkedin', contact.draftLinkedinMessage!)}>
              {copiedField === 'linkedin' ? 'Copiato ✓' : 'Copia'}
            </button>
          </div>
        </label>
      )}
      {contact.draftEmailBody && (
        <>
          <label className="cover-letter-field">
            Oggetto email
            <div className="apply-email-copy-row">
              <span>{contact.draftEmailSubject}</span>
              <button type="button" className="link-btn" onClick={() => copy('subject', contact.draftEmailSubject!)}>
                {copiedField === 'subject' ? 'Copiato ✓' : 'Copia'}
              </button>
            </div>
          </label>
          <label className="cover-letter-field">
            Corpo email (a {contact.email})
            <div className="apply-email-copy-row apply-email-body">
              <pre>{contact.draftEmailBody}</pre>
              <button type="button" className="link-btn" onClick={() => copy('body', contact.draftEmailBody!)}>
                {copiedField === 'body' ? 'Copiato ✓' : 'Copia'}
              </button>
            </div>
          </label>
        </>
      )}
    </div>
  );
}
