import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  fetchChatMessages, sendChatMessage, regenerateCvViaChat, regenerateCoverLetterViaChat,
  type ChatMessage,
} from '../lib/queries';
import { ApiError } from '../lib/api';

interface Props {
  applicationId: string;
  company: string;
  onClose: () => void;
}

/**
 * Fase 6 chat layer (D7.3 confirmed by the user, D9 in server/DECISIONS.md)
 * — an additional conversational layer over the Tracker's own "Tailor CV"/
 * "Tailor Cover letter" actions (D8's in-place LaTeX patching), not a
 * replacement. The conversation is auto-seeded server-side on a right/up
 * swipe (zero LLM cost) — this component only reads/appends, it never
 * triggers the seed itself. Regenerating here posts a confirmation message
 * into the chat itself (see run-chat.mjs's CHAT_ACTION_NOTE); the result —
 * PDF download, diff view — is viewed the same way as any other tailoring
 * run, from the Tracker card's own TailorActions, not from this modal.
 *
 * Free-form Q&A ("Invia") and the two regenerate actions are deliberately
 * separate: typing a question and pressing "Invia" never generates a
 * document, and clicking "Rigenera CV su misura"/"Genera cover letter"
 * never happens without an explicit click — same cost-gating philosophy as
 * the rest of Fase 6, confirmed by the user over the roadmap's literal
 * "auto-generate on every like" framing.
 */
export function ChatModal({ applicationId, company, onClose }: Props) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [regenerating, setRegenerating] = useState<'cv' | 'coverLetter' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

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

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel chat-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>💬 Chat — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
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
