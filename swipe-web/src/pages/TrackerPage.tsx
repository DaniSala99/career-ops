import { useEffect, useState } from 'react';
import { fetchApplications, updateApplicationStatus } from '../lib/queries';
import type { ApplicationEntry, ApplicationStatus } from '../lib/types';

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

export function TrackerPage() {
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closedOpen, setClosedOpen] = useState(false);
  const [dragOverColumn, setDragOverColumn] = useState<ApplicationStatus | null>(null);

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
            />
          ))}
        </div>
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
}

function KanbanColumn({ label, entries, isDragOver, onDragOver, onDragLeave, onDrop, onStatusChange }: ColumnProps) {
  return (
    <div
      className={`kanban-column${isDragOver ? ' drag-over' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h3 className="kanban-column-title">{label} <span className="kanban-count">{entries.length}</span></h3>
      <div className="kanban-cards">
        {entries.map(({ application, job }) => (
          <div
            key={application.id}
            className="kanban-card"
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/application-id', application.id)}
          >
            <strong className="kanban-card-company">{job.company}</strong>
            <a className="kanban-card-role" href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
            {application.appliedAt && (
              <span className="kanban-card-date">Candidata: {new Date(application.appliedAt).toLocaleDateString()}</span>
            )}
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
