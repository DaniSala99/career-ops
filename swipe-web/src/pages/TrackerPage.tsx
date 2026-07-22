import { useEffect, useState } from 'react';
import { fetchApplications, updateApplicationStatus, triggerApplyAnalysis, triggerTailorCv } from '../lib/queries';
import { TailoredCvModal } from '../components/TailoredCvModal';
import type { ApplicationEntry, ApplicationStatus, ApplyAnalysisVerdict } from '../lib/types';
import { ApiError } from '../lib/api';

// Forward-progressing funnel columns (roadmap Fase 4.4's kanban). Terminal
// negative outcomes (rejected/discarded/skip) are grouped into one collapsed
// "Chiuse" column instead of three more columns nobody scrolls to the right
// to see — this mirrors data/applications.md's canonical states
// (templates/states.yml) without turning the board into nine equally-weighted
// columns for what is really "still going" vs. "closed".
const FUNNEL: ApplicationStatus[] = ['evaluated', 'applied', 'responded', 'interview', 'offer', 'hired'];
const CLOSED: ApplicationStatus[] = ['rejected', 'discarded', 'skip'];

const COLUMN_LABELS: Record<ApplicationStatus, string> = {
  evaluated: 'Valutate',
  applied: 'Candidate',
  responded: 'Risposte',
  interview: 'Colloquio',
  offer: 'Offerta',
  hired: 'Assunto',
  rejected: 'Rifiutate',
  discarded: 'Scartate',
  skip: 'Skip',
};

// Fase 5's classifier verdict, roadmap's own three-class naming.
const MODE_BADGE: Record<ApplyAnalysisVerdict['mode'], { emoji: string; label: string }> = {
  auto: { emoji: '🟢', label: 'Auto' },
  assisted: { emoji: '🟡', label: 'Assistita' },
  manual: { emoji: '🔴', label: 'Manuale' },
};

// Analysis runs in the background server-side (fire-and-forget on the
// swipe that created this application — see server/README.md's
// modules/swipes) and took 3-7s in practice while building it; re-fetching
// once after that window picks up the result without polling forever.
const ANALYSIS_REFRESH_DELAY_MS = 5000;

export function TrackerPage() {
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closedOpen, setClosedOpen] = useState(false);
  const [dragOverColumn, setDragOverColumn] = useState<ApplicationStatus | null>(null);
  const [analyzing, setAnalyzing] = useState<Set<string>>(new Set());
  const [tailoring, setTailoring] = useState<Set<string>>(new Set());
  const [tailorErrors, setTailorErrors] = useState<Record<string, string>>({});
  const [viewingDoc, setViewingDoc] = useState<{ company: string; content: string } | null>(null);

  function reload() {
    fetchApplications().then(setEntries).catch((err) => setError(err.message));
  }

  useEffect(reload, []);

  async function changeStatus(id: string, status: ApplicationStatus) {
    // Optimistic update, then reconcile — a full reload also picks up the
    // appliedAt auto-stamp the server applies on a transition into 'applied'.
    setEntries((current) =>
      (current ?? []).map((e) => (e.application.id === id ? { ...e, application: { ...e.application, status } } : e)),
    );
    try {
      await updateApplicationStatus(id, status);
      reload();
    } catch (err) {
      console.error('status update failed', err);
      reload();
    }
  }

  function analyzeJob(jobId: string) {
    setAnalyzing((current) => new Set(current).add(jobId));
    triggerApplyAnalysis(jobId)
      .catch((err) => console.error('apply-analysis trigger failed', err))
      .finally(() => {
        setTimeout(() => {
          setAnalyzing((current) => {
            const next = new Set(current);
            next.delete(jobId);
            return next;
          });
          reload();
        }, ANALYSIS_REFRESH_DELAY_MS);
      });
  }

  async function tailorCv(applicationId: string, company: string) {
    setTailoring((current) => new Set(current).add(applicationId));
    setTailorErrors((current) => { const next = { ...current }; delete next[applicationId]; return next; });
    try {
      const doc = await triggerTailorCv(applicationId);
      setViewingDoc({ company, content: doc.content });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Errore imprevisto';
      setTailorErrors((current) => ({ ...current, [applicationId]: message }));
    } finally {
      setTailoring((current) => {
        const next = new Set(current);
        next.delete(applicationId);
        return next;
      });
    }
  }

  function handleDrop(status: ApplicationStatus) {
    // Returns the actual drop handler — must NOT call setState here itself:
    // this factory runs during render (onDrop={handleDrop(status)} below), so
    // a setState call in its own body (not in the returned closure) fires on
    // every render and re-triggers one, an infinite loop caught live via a
    // real Playwright run ("Too many re-renders").
    return (e: React.DragEvent) => {
      e.preventDefault();
      setDragOverColumn(null);
      const id = e.dataTransfer.getData('text/application-id');
      if (id) changeStatus(id, status);
    };
  }

  if (error) return <p className="error">Errore nel caricare il tracker: {error}</p>;
  if (entries === null) return <p className="loading">Caricamento…</p>;
  if (entries.length === 0) {
    return <p className="empty">Nessuna application ancora — swipa "mi interessa" su un'offerta per iniziare a tracciarla.</p>;
  }

  const byStatus = (status: ApplicationStatus) => entries.filter((e) => e.application.status === status);
  const closedCount = CLOSED.reduce((sum, s) => sum + byStatus(s).length, 0);

  return (
    <div className="kanban">
      <div className="kanban-columns">
        {FUNNEL.map((status) => (
          <KanbanColumn
            key={status}
            label={COLUMN_LABELS[status]}
            entries={byStatus(status)}
            isDragOver={dragOverColumn === status}
            onDragOver={(e) => { e.preventDefault(); setDragOverColumn(status); }}
            onDragLeave={() => setDragOverColumn(null)}
            onDrop={handleDrop(status)}
            onStatusChange={changeStatus}
            analyzing={analyzing}
            onAnalyze={analyzeJob}
            tailoring={tailoring}
            tailorErrors={tailorErrors}
            onTailor={tailorCv}
          />
        ))}
      </div>

      <button className="kanban-closed-toggle" onClick={() => setClosedOpen((v) => !v)}>
        {closedOpen ? '▾' : '▸'} Chiuse ({closedCount})
      </button>
      {closedOpen && (
        <div className="kanban-columns kanban-columns-closed">
          {CLOSED.map((status) => (
            <KanbanColumn
              key={status}
              label={COLUMN_LABELS[status]}
              entries={byStatus(status)}
              isDragOver={dragOverColumn === status}
              onDragOver={(e) => { e.preventDefault(); setDragOverColumn(status); }}
              onDragLeave={() => setDragOverColumn(null)}
              onDrop={handleDrop(status)}
              onStatusChange={changeStatus}
              analyzing={analyzing}
              onAnalyze={analyzeJob}
              tailoring={tailoring}
              tailorErrors={tailorErrors}
              onTailor={tailorCv}
            />
          ))}
        </div>
      )}

      {viewingDoc && (
        <TailoredCvModal company={viewingDoc.company} content={viewingDoc.content} onClose={() => setViewingDoc(null)} />
      )}
    </div>
  );
}

interface ColumnProps {
  label: string;
  entries: ApplicationEntry[];
  isDragOver: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onStatusChange: (id: string, status: ApplicationStatus) => void;
  analyzing: Set<string>;
  onAnalyze: (jobId: string) => void;
  tailoring: Set<string>;
  tailorErrors: Record<string, string>;
  onTailor: (applicationId: string, company: string) => void;
}

function KanbanColumn({
  label, entries, isDragOver, onDragOver, onDragLeave, onDrop, onStatusChange,
  analyzing, onAnalyze, tailoring, tailorErrors, onTailor,
}: ColumnProps) {
  return (
    <div
      className={`kanban-column${isDragOver ? ' drag-over' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h3 className="kanban-column-title">{label} <span className="kanban-count">{entries.length}</span></h3>
      <div className="kanban-cards">
        {entries.map(({ application, job, applyAnalysis }) => (
          <div
            key={application.id}
            className="kanban-card"
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/application-id', application.id)}
          >
            <div className="kanban-card-header">
              <strong className="kanban-card-company">{job.company}</strong>
              {applyAnalysis && (
                <span
                  className={`apply-mode-badge apply-mode-${applyAnalysis.mode}`}
                  title={applyAnalysis.hasCaptcha ? 'Richiede di risolvere un CAPTCHA' : applyAnalysis.requiresLogin ? 'Richiede un account/login' : undefined}
                >
                  {MODE_BADGE[applyAnalysis.mode].emoji} {MODE_BADGE[applyAnalysis.mode].label}
                </span>
              )}
            </div>
            <a className="kanban-card-role" href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
            {application.appliedAt && (
              <span className="kanban-card-date">Candidata: {new Date(application.appliedAt).toLocaleDateString()}</span>
            )}
            {!applyAnalysis && (
              <button
                type="button"
                className="link-btn kanban-analyze-btn"
                disabled={analyzing.has(job.id)}
                onClick={() => onAnalyze(job.id)}
              >
                {analyzing.has(job.id) ? 'Analisi in corso…' : 'Analizza candidatura'}
              </button>
            )}
            <button
              type="button"
              className="link-btn kanban-analyze-btn"
              disabled={tailoring.has(application.id)}
              onClick={() => onTailor(application.id, job.company)}
            >
              {tailoring.has(application.id) ? 'Genero il CV…' : 'Genera CV su misura'}
            </button>
            {tailorErrors[application.id] && <span className="tailor-error">{tailorErrors[application.id]}</span>}
            {/* Accessible/mobile fallback for the drag gesture — a touch
               device dragging a native draggable div between columns is
               unreliable (untested here, see swipe-web/README.md's open
               "real touch device" gap), so a select always works too. */}
            <select
              className="kanban-card-select"
              value={application.status}
              onChange={(e) => onStatusChange(application.id, e.target.value as ApplicationStatus)}
            >
              {[...FUNNEL, ...CLOSED].map((s) => <option key={s} value={s}>{COLUMN_LABELS[s]}</option>)}
            </select>
          </div>
        ))}
        {entries.length === 0 && <p className="kanban-empty">—</p>}
      </div>
    </div>
  );
}
