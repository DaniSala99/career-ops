import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface Props {
  company: string;
  content: string;
  onClose: () => void;
}

/**
 * Fase 6's tailored-CV result viewer. Markdown-only for now — no LaTeX/HTML/
 * PDF render yet (server/README.md's modules/tailor), so this is the whole
 * output surface: the model's tailored markdown, rendered read-only. No
 * diff-against-canonical view yet either (the roadmap calls for one before
 * trusting a tailored doc blindly) — an honest gap, not fixed here.
 */
export function TailoredCvModal({ company, content, onClose }: Props) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>CV su misura — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>
        <div className="modal-body">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
        </div>
      </div>
    </div>
  );
}
