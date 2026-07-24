import { diffLines } from 'diff';

interface DiffSection {
  label: string;
  oldText: string;
  newText: string;
}

interface Props {
  title: string;
  sections: DiffSection[];
  onClose: () => void;
}

/**
 * Before/after view for a tailored document (roadmap's own requirement: see
 * exactly what changed before trusting it) — line-level diff (`diffLines`,
 * jsdiff) between the canonical source the user uploaded and the tailored
 * result for this application. Deliberately a raw text diff, not a
 * field-by-field one: re-parsing `.tex` structure client-side would duplicate
 * lib/latex-content.mjs/lib/letter-content.mjs's logic instead of reusing it,
 * and a line diff is already readable for both a CV's bullet list and a
 * cover letter's info.tex/body.tex.
 */
export function DiffModal({ title, sections, onClose }: Props) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel diff-modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>Differenze — {title}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>
        <div className="modal-body">
          {sections.map((section) => (
            <div key={section.label} className="diff-section">
              <h4>{section.label}</h4>
              <DiffText oldText={section.oldText} newText={section.newText} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DiffText({ oldText, newText }: { oldText: string; newText: string }) {
  if (oldText === newText) {
    return <p className="diff-unchanged-note">Nessuna modifica in questa sezione.</p>;
  }
  const parts = diffLines(oldText, newText);
  return (
    <pre className="diff-text">
      {parts.map((part, i) => (
        <span
          key={i}
          className={part.added ? 'diff-added' : part.removed ? 'diff-removed' : 'diff-unchanged'}
        >
          {part.value}
        </span>
      ))}
    </pre>
  );
}
