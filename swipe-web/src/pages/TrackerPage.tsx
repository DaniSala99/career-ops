import { useEffect, useState } from 'react';
import { fetchApplications, updateApplicationStatus } from '../lib/queries';
import type { ApplicationEntry, ApplicationStatus } from '../lib/types';

// Mirrors templates/states.yml — kept in sync by hand, same convention as
// the DB enum in server/src/db/schema.mjs's own comment.
const STATUSES: ApplicationStatus[] = [
  'evaluated', 'applied', 'responded', 'interview',
  'offer', 'rejected', 'discarded', 'skip', 'hired',
];

export function TrackerPage() {
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  function reload() {
    fetchApplications().then(setEntries).catch((err) => setError(err.message));
  }

  useEffect(reload, []);

  async function handleStatusChange(id: string, status: ApplicationStatus) {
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

  if (error) return <p className="error">Errore nel caricare il tracker: {error}</p>;
  if (entries === null) return <p className="loading">Caricamento…</p>;
  if (entries.length === 0) {
    return <p className="empty">Nessuna application ancora — swipa "mi interessa" su un'offerta per iniziare a tracciarla.</p>;
  }

  return (
    <table className="tracker-table">
      <thead>
        <tr>
          <th>Azienda</th>
          <th>Ruolo</th>
          <th>Stato</th>
          <th>Candidatura inviata</th>
        </tr>
      </thead>
      <tbody>
        {entries.map(({ application, job }) => (
          <tr key={application.id}>
            <td>{job.company}</td>
            <td><a href={job.url} target="_blank" rel="noreferrer">{job.title}</a></td>
            <td>
              <select value={application.status} onChange={(e) => handleStatusChange(application.id, e.target.value as ApplicationStatus)}>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </td>
            <td>{application.appliedAt ? new Date(application.appliedAt).toLocaleDateString() : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
