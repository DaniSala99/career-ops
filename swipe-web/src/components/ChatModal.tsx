import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  fetchChatMessages, sendChatMessage, regenerateCvViaChat, regenerateCoverLetterViaChat,
  tailorCvForApplication, tailorCoverLetterForApplication,
  fetchCanonicalCv, fetchCanonicalCoverLetter, fetchBundleFile,
  findContact, prepareApplication, triggerApplyEmail,
  type ChatMessage, type ApplyPreviewReport,
} from '../lib/queries';
import { ApiError } from '../lib/api';
import type { ApplyAnalysisVerdict, ContactLookup } from '../lib/types';
import { TailorActions, type TailorOutcome } from './TailorActions';
import { ContactDetails } from './ContactDetails';
import type { DiffState } from '../pages/TrackerPage';

interface Props {
  applicationId: string;
  company: string;
  applyAnalysis: ApplyAnalysisVerdict | null;
  contact: ContactLookup | null;
  onClose: () => void;
  onOpenDiff: (diff: DiffState) => void;
  onOpenApplyPreview: (preview: { applicationId: string; company: string; report: ApplyPreviewReport }) => void;
  onOpenEmail: (email: { company: string; subject: string; body: string; recipientEmail: string }) => void;
}

/**
 * Fase 6 chat layer (D7.3 confirmed by the user, D9 in server/DECISIONS.md)
 * — an additional conversational layer over the Tracker's own tailoring
 * actions (D8's in-place LaTeX patching), not a replacement. The
 * conversation is auto-seeded server-side on a right swipe (zero LLM cost)
 * — this component only reads/appends, it never triggers the seed itself.
 *
 * Since the Tracker redesign (docs/superpowers/specs/
 * 2026-08-07-tracker-tabs-redesign-design.md) this modal also owns every
 * per-application action that used to live on the Tracker card: tailoring
 * CV/cover letter (with PDF download + diff), "Trova contatto", and the
 * conditional apply-preview/apply-email actions — the card itself is now
 * just company/title/badge/status. `onOpenDiff`/`onOpenApplyPreview`/
 * `onOpenEmail` bubble the three full-screen overlay results up to
 * TrackerPage, which still owns those (they need to render above this
 * modal, not nested a third level deep) — everything else (tailoring/
 * contact/apply-prep busy-and-error state) lives locally here now, scoped
 * to the one applicationId this modal is already open for.
 *
 * Free-form Q&A ("Invia") and the two regenerate actions are deliberately
 * separate: typing a question and pressing "Invia" never generates a
 * document, and clicking "Rigenera CV su misura"/"Genera cover letter"
 * never happens without an explicit click — same cost-gating philosophy as
 * the rest of Fase 6, confirmed by the user over the roadmap's literal
 * "auto-generate on every like" framing.
 */

// Known failure reasons from findContactForApplication/lookupContact
// (server/src/modules/contacts) — found live (2026-08-07): a bare
// "Nessun contatto trovato (search_error_403)" told the user nothing
// actionable. `plan_restricted` in particular is common (Apollo's People
// Search API requires a paid Apollo plan; a Free-plan key gets a real
// HTTP 403 with error_code "API_INACCESSIBLE"), so it's worth a specific,
// non-technical message rather than falling through to the generic one.
const CONTACT_LOOKUP_FAILURE_MESSAGES: Record<string, string> = {
  no_apollo_key: 'Nessuna chiave Apollo configurata — aggiungila in Impostazioni.',
  quota_exceeded: 'Crediti Apollo esauriti o rate limit raggiunto — riprova più tardi.',
  plan_restricted: 'Il piano Apollo collegato non include l’accesso a questa funzione (serve un piano a pagamento) — vedi apollo.io/pricing.',
  no_match: 'Nessun contatto trovato per questa azienda su Apollo.',
  network_error: 'Apollo non ha risposto — riprova più tardi.',
  invalid_response: 'Risposta di Apollo non valida — riprova più tardi.',
};

function describeContactLookupFailure(reason?: string): string {
  if (!reason) return 'Nessun contatto trovato.';
  return CONTACT_LOOKUP_FAILURE_MESSAGES[reason] ?? `Nessun contatto trovato (${reason}).`;
}
export function ChatModal({
  applicationId, company, applyAnalysis, contact, onClose, onOpenDiff, onOpenApplyPreview, onOpenEmail,
}: Props) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [regenerating, setRegenerating] = useState<'cv' | 'coverLetter' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Tailoring — moved here from TrackerPage.tsx, unchanged behavior.
  const [tailoring, setTailoring] = useState<Set<string>>(new Set());
  const [tailorErrors, setTailorErrors] = useState<Record<string, string>>({});
  const [tailorResults, setTailorResults] = useState<Record<string, TailorOutcome>>({});
  const [diffLoading, setDiffLoading] = useState<string | null>(null);

  // Trova contatto — scoped to this one application now (was a Set keyed by
  // applicationId in TrackerPage; here there's only ever one).
  const [findingContact, setFindingContact] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [localContact, setLocalContact] = useState<ContactLookup | null>(contact);

  // Apply-preview / apply-email — same pattern, scoped to this application.
  const [applyPreparing, setApplyPreparing] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [generatingEmail, setGeneratingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  function reload() {
    fetchChatMessages(applicationId).then(setMessages).catch((err) => setError(err instanceof ApiError ? err.message : 'Errore imprevisto'));
  }
  useEffect(reload, [applicationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  async function send() {
    const text = input.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    setInput('');
    // Optimistic: show the user's own message immediately, reconcile after.
    setMessages((cur) => [...(cur ?? []), { id: `optimistic-${Date.now()}`, role: 'user', content: text, createdAt: new Date().toISOString() }]);
    try {
      await sendChatMessage(applicationId, text);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Errore imprevisto');
      reload(); // reconcile away the optimistic bubble if the send actually failed server-side
    } finally {
      setSending(false);
    }
  }

  async function regenerateCv() {
    setRegenerating('cv');
    setError(null);
    try {
      await regenerateCvViaChat(applicationId);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Errore imprevisto durante la generazione del CV');
    } finally {
      setRegenerating(null);
    }
  }

  async function regenerateCoverLetter() {
    setRegenerating('coverLetter');
    setError(null);
    try {
      await regenerateCoverLetterViaChat(applicationId);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Errore imprevisto durante la generazione della cover letter');
    } finally {
      setRegenerating(null);
    }
  }

  async function runTailor(id: string, kind: 'cv' | 'cover_letter') {
    const key = `${id}:${kind}`;
    setTailoring((current) => new Set(current).add(key));
    setTailorErrors((current) => { const next = { ...current }; delete next[key]; return next; });
    try {
      const result = kind === 'cv'
        ? await tailorCvForApplication(id)
        : await tailorCoverLetterForApplication(id);
      const cvResult = kind === 'cv' ? (result as Awaited<ReturnType<typeof tailorCvForApplication>>) : null;
      setTailorResults((current) => ({
        ...current,
        [key]: {
          kind,
          compile: result.compile,
          documentId: result.document.id,
          content: cvResult?.document.content,
          droppedSlots: cvResult?.droppedSlots,
          tailored: result.tailored,
          reason: result.reason,
        },
      }));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Errore imprevisto';
      setTailorErrors((current) => ({ ...current, [key]: message }));
    } finally {
      setTailoring((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  async function openDiff(id: string, kind: 'cv' | 'cover_letter') {
    const key = `${id}:${kind}`;
    const result = tailorResults[key];
    if (!result) return;
    setDiffLoading(key);
    try {
      if (kind === 'cv') {
        const canonical = await fetchCanonicalCv();
        if (canonical.format === 'pdf_uploaded') {
          setTailorErrors((current) => ({ ...current, [key]: 'CV canonico è un PDF caricato così com\'è — nessun testo da confrontare' }));
          return;
        }
        onOpenDiff({
          title: `CV — ${company}`,
          sections: [{ label: 'CV (.tex)', oldText: canonical.content, newText: result.content ?? '' }],
        });
      } else {
        const canonical = await fetchCanonicalCoverLetter();
        if (canonical.format === 'pdf_uploaded') {
          setTailorErrors((current) => ({ ...current, [key]: 'Cover letter canonica è un PDF caricato così com\'è — nessun testo da confrontare' }));
          return;
        }
        const [tailoredInfo, tailoredBody] = await Promise.all([
          fetchBundleFile(id, result.documentId, 'info.tex'),
          fetchBundleFile(id, result.documentId, 'body.tex'),
        ]);
        onOpenDiff({
          title: `Cover letter — ${company}`,
          sections: [
            { label: 'info.tex', oldText: canonical.infoTex, newText: tailoredInfo },
            { label: 'body.tex', oldText: canonical.bodyTex, newText: tailoredBody },
          ],
        });
      }
    } catch (err) {
      setTailorErrors((current) => ({ ...current, [key]: err instanceof ApiError ? err.message : 'Errore nel caricare le differenze' }));
    } finally {
      setDiffLoading(null);
    }
  }

  async function runFindContact() {
    setFindingContact(true);
    setContactError(null);
    try {
      const result = await findContact(applicationId);
      if (result.found && result.contact) {
        setLocalContact(result.contact);
      } else {
        setContactError(describeContactLookupFailure(result.reason));
      }
    } catch (err) {
      setContactError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setFindingContact(false);
    }
  }

  async function runPrepareApplication() {
    setApplyPreparing(true);
    setApplyError(null);
    try {
      const { report } = await prepareApplication(applicationId);
      onOpenApplyPreview({ applicationId, company, report });
    } catch (err) {
      setApplyError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setApplyPreparing(false);
    }
  }

  async function generateApplyEmail() {
    setGeneratingEmail(true);
    setEmailError(null);
    try {
      const draft = await triggerApplyEmail(applicationId);
      onOpenEmail({ company, subject: draft.subject, body: draft.body, recipientEmail: draft.recipientEmail });
    } catch (err) {
      setEmailError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setGeneratingEmail(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel chat-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>💬 Chat — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>

        <div className="chat-docs-section">
          <h4 className="chat-docs-title">Documenti e contatto</h4>
          <TailorActions
            applicationId={applicationId}
            company={company}
            tailoring={tailoring}
            tailorErrors={tailorErrors}
            tailorResults={tailorResults}
            onTailor={runTailor}
            diffLoading={diffLoading}
            onOpenDiff={(id, kind) => openDiff(id, kind)}
          />
          <div className="tailor-action-row">
            <button type="button" className="link-btn" disabled={findingContact} onClick={runFindContact}>
              {findingContact ? 'Cerco contatto…' : localContact ? 'Aggiorna contatto' : 'Trova contatto'}
            </button>
            {contactError && <span className="tailor-error">{contactError}</span>}
          </div>
          {localContact && <ContactDetails contact={localContact} />}

          {applyAnalysis?.mode === 'auto' && (
            <div className="tailor-action-row">
              <button type="button" className="link-btn" disabled={applyPreparing} onClick={runPrepareApplication}>
                {applyPreparing ? 'Compilo il modulo…' : '📋 Prepara candidatura (anteprima)'}
              </button>
              {applyError && <span className="tailor-error">{applyError}</span>}
            </div>
          )}
          {applyAnalysis?.mode === 'email' && (
            <div className="tailor-action-row">
              <button type="button" className="link-btn" disabled={generatingEmail} onClick={generateApplyEmail}>
                {generatingEmail ? 'Genero la bozza…' : 'Genera bozza email'}
              </button>
              {emailError && <span className="tailor-error">{emailError}</span>}
            </div>
          )}
        </div>

        <div className="chat-messages" ref={scrollRef}>
          {messages === null && <p className="loading">Caricamento…</p>}
          {messages?.length === 0 && <p className="empty">Nessun messaggio ancora.</p>}
          {messages?.map((m) => (
            <div key={m.id} className={`chat-bubble chat-bubble-${m.role}`}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
            </div>
          ))}
        </div>

        {error && <p className="tailor-error">{error}</p>}

        <div className="chat-input-row">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Scrivi un messaggio, o aggiungi indicazioni prima di rigenerare un documento…"
            rows={2}
          />
          <button type="button" className="primary-btn" disabled={sending || !input.trim()} onClick={send}>
            {sending ? 'Invio…' : 'Invia'}
          </button>
        </div>
        <div className="chat-actions">
          <button type="button" className="link-btn" disabled={!!regenerating} onClick={regenerateCv}>
            {regenerating === 'cv' ? 'Genero il CV…' : 'Rigenera CV su misura'}
          </button>
          <button type="button" className="link-btn" disabled={!!regenerating} onClick={regenerateCoverLetter}>
            {regenerating === 'coverLetter' ? 'Genero la cover letter…' : 'Genera cover letter'}
          </button>
        </div>
      </div>
    </div>
  );
}
