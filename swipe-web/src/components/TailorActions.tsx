import { downloadTailoredPdf } from '../lib/queries';
import type { CompileResult } from '../lib/queries';

// Fase 6, D8 (server/DECISIONS.md): the system never authors a CV or cover
// letter from scratch. These two actions tailor the user's OWN uploaded
// documents (Settings page) in place for one application — see
// server/README.md's modules/tailor. Moved here from TrackerPage.tsx when
// the Tracker redesign consolidated all per-application actions into the
// chat modal (see docs/superpowers/specs/2026-08-07-tracker-tabs-redesign-design.md) —
// unchanged internals, just a standalone component now that ChatModal is
// its only consumer.
export interface TailorOutcome {
  kind: 'cv' | 'cover_letter';
  compile: CompileResult;
  documentId: string;
  content?: string | null; // populated for 'cv' (the patched .tex) — null for a path-(a) PDF-as-is result; cover-letter content is fetched on demand for the diff view
  droppedSlots?: { id: string; reason: string }[]; // 'cv' only — slots the budget-retry loop couldn't fit, left unpatched
  // false only when the canonical CV is a path-(a) PDF-as-is upload (no
  // prose to tailor, no LLM call) — see server/README.md's modules/tailor.
  tailored?: boolean;
  reason?: string;
}

interface TailorActionsProps {
  applicationId: string;
  company: string;
  tailoring: Set<string>;
  tailorErrors: Record<string, string>;
  tailorResults: Record<string, TailorOutcome>;
  onTailor: (applicationId: string, kind: 'cv' | 'cover_letter') => void;
  diffLoading: string | null;
  onOpenDiff: (applicationId: string, kind: 'cv' | 'cover_letter', company: string) => void;
}

const TAILOR_LABELS: Record<'cv' | 'cover_letter', string> = { cv: 'CV', cover_letter: 'Cover letter' };

/** One row per document kind (cv/cover_letter): a tailor button, then its own compile/error state — see server/DECISIONS.md D8. */
export function TailorActions({
  applicationId, company, tailoring, tailorErrors, tailorResults, onTailor, diffLoading, onOpenDiff,
}: TailorActionsProps) {
  return (
    <div className="tailor-actions">
      {(['cv', 'cover_letter'] as const).map((kind) => {
        const key = `${applicationId}:${kind}`;
        const busy = tailoring.has(key);
        const result = tailorResults[key];
        const errorMsg = tailorErrors[key];
        return (
          <div key={kind} className="tailor-action-row">
            <button type="button" className="link-btn" disabled={busy} onClick={() => onTailor(applicationId, kind)}>
              {busy ? `Tailoro ${TAILOR_LABELS[kind]}…` : `Tailor ${TAILOR_LABELS[kind]}`}
            </button>
            {errorMsg && <span className="tailor-error">{errorMsg}</span>}
            {result && result.kind === kind && (
              <>
                {result.compile.compiled && result.compile.pdfDocument ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => downloadTailoredPdf(applicationId, result.compile.pdfDocument!.id, `${TAILOR_LABELS[kind]}.pdf`)}
                  >
                    ⬇️ PDF{result.compile.lengthGate?.checked && result.compile.lengthGate.valid === false ? ' (lunghezza da rivedere)' : ''}
                  </button>
                ) : (
                  <span className="tailor-error">{result.compile.error || 'Compilazione non riuscita'}</span>
                )}
                {result.tailored === false ? (
                  // Path (a), roadmap Fase 6.3: a ready-made PDF canonical CV
                  // has no prose to diff against — the diff view only applies
                  // to the tailorable .tex path.
                  <span className="tailor-hint" title={result.reason}>📎 PDF usato così com'è</span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={diffLoading === key}
                      onClick={() => onOpenDiff(applicationId, kind, company)}
                    >
                      {diffLoading === key ? 'Carico…' : '📝 Vedi differenze'}
                    </button>
                    {result.droppedSlots && result.droppedSlots.length > 0 && (
                      <span
                        className="tailor-warning"
                        title={result.droppedSlots.map((d) => d.reason).join('\n')}
                      >
                        ⚠️ {result.droppedSlots.length} {result.droppedSlots.length === 1 ? 'sezione lasciata' : 'sezioni lasciate'} invariata (budget)
                      </span>
                    )}
                    {result.compile.pageCountWarning && (
                      <span className="tailor-warning" title={result.compile.pageCountWarning}>
                        ⚠️ Pagina extra probabile — controlla il PDF
                      </span>
                    )}
                    {!!result.compile.blankPagesRemoved && (
                      <span
                        className="tailor-hint"
                        title="Una pagina finale completamente bianca è stata rilevata e rimossa automaticamente dal PDF compilato."
                      >
                        📄 {result.compile.blankPagesRemoved === 1 ? 'Pagina bianca rimossa' : `${result.compile.blankPagesRemoved} pagine bianche rimosse`}
                      </span>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
