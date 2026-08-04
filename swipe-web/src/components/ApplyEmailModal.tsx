import { useState } from 'react';

interface Props {
  company: string;
  subject: string;
  body: string;
  recipientEmail: string;
  onClose: () => void;
}

/**
 * Result viewer for a generated application-email draft (D7.4) — plain text,
 * not markdown (an email body isn't rendered rich text), with copy buttons
 * for subject/body since the whole point is pasting into an email client.
 * No PDF download, unlike TailoredCvModal/CoverLetterModal — see
 * server/README.md's modules/tailor cover-letter/apply-email sections for why.
 */
export function ApplyEmailModal({ company, subject, body, recipientEmail, onClose }: Props) {
  const [copiedField, setCopiedField] = useState<'subject' | 'body' | null>(null);

  async function copy(field: 'subject' | 'body', text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1500);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>Bozza email — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>
        <div className="modal-body">
          <p className="cover-letter-form-hint">
            Destinatario: <strong>{recipientEmail}</strong> — questa è l'unica via di candidatura
            rilevata per questa offerta (nessun form online trovato). Rivedi il testo prima di
            inviarlo: non viene mai inviato automaticamente.
          </p>
          <label className="cover-letter-field">
            Oggetto
            <div className="apply-email-copy-row">
              <span>{subject}</span>
              <button type="button" className="link-btn" onClick={() => copy('subject', subject)}>
                {copiedField === 'subject' ? 'Copiato ✓' : 'Copia'}
              </button>
            </div>
          </label>
          <label className="cover-letter-field">
            Corpo del messaggio
            <div className="apply-email-copy-row apply-email-body">
              <pre>{body}</pre>
              <button type="button" className="link-btn" onClick={() => copy('body', body)}>
                {copiedField === 'body' ? 'Copiato ✓' : 'Copia'}
              </button>
            </div>
          </label>
        </div>
      </div>
    </div>
  );
}
