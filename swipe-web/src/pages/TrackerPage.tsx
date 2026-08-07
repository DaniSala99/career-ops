import { useEffect, useState } from 'react';
import { fetchApplications, updateApplicationStatus, triggerApplyAnalysis } from '../lib/queries';
import type { ApplyPreviewReport } from '../lib/queries';
import { DiffModal } from '../components/DiffModal';
import { ApplyPreviewModal } from '../components/ApplyPreviewModal';
import { ApplyEmailModal } from '../components/ApplyEmailModal';
import { ChatModal } from '../components/ChatModal';
import type { ApplicationEntry, ApplicationStatus, ApplyAnalysisVerdict } from '../lib/types';

// Tabs replace the earlier kanban columns (docs/superpowers/specs/
// 2026-08-07-tracker-tabs-redesign-design.md) — same forward-funnel order,
// same "closed statuses grouped, not three more equally-weighted slots"
// rationale the kanban version already used, just one tab instead of a
// collapsed section.
const FUNNEL: ApplicationStatus[] = ['evaluated', 'applied', 'responded', 'interview', 'offer', 'hired'];
const CLOSED: ApplicationStatus[] = ['rejected', 'discarded', 'skip'];
type Tab = ApplicationStatus | 'closed';

const TAB_LABELS: Record<Tab, string> = {
  evaluated: 'Valutate',
  applied: 'Candidate',
  responded: 'Risposte',
  interview: 'Colloquio',
  offer: 'Offerta',
  hired: 'Assunto',
  closed: 'Chiuse',
  rejected: 'Rifiutate',
  discarded: 'Scartate',
  skip: 'Skip',
};

// Fase 5's classifier verdict, roadmap's own naming — 'email' added in D7.4
// (server/DECISIONS.md).
const MODE_BADGE: Record<ApplyAnalysisVerdict['mode'], { emoji: string; label: string }> = {
  auto: { emoji: '🟢', label: 'Auto' },
  assisted: { emoji: '🟡', label: 'Assistita' },
  manual: { emoji: '🔴', label: 'Manuale' },
  email: { emoji: '📧', label: 'Via email' },
};

// Analysis runs in the background server-side (fire-and-forget on the
// swipe that created this application — see server/README.md's
// modules/swipes) and took 3-7s in practice while building it; re-fetching
// once after that window picks up the result without polling forever.
const ANALYSIS_REFRESH_DELAY_MS = 5000;

export interface DiffSection { label: string; oldText: string; newText: string; }
export interface DiffState { title: string; sections: DiffSection[]; }

export function TrackerPage() {
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('evaluated');
  const [analyzing, setAnalyzing] = useState<Set<string>>(new Set());
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [applyPreview, setApplyPreview] = useState<{ applicationId: string; company: string; report: ApplyPreviewReport } | null>(null);
  const [viewingEmail, setViewingEmail] = useState<{ company: string; subject: string; body: string; recipientEmail: string } | null>(null);
  const [chattingWith, setChattingWith] = useState<ApplicationEntry | null>(null);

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

  if (error) return <p className="error">Errore nel caricare il tracker: {error}</p>;
  if (entries === null) return <p className="loading">Caricamento…</p>;
  if (entries.length === 0) {
    return <p className="empty">Nessuna application ancora — swipa "mi interessa" su un'offerta per iniziare a tracciarla.</p>;
  }

  const byStatus = (status: ApplicationStatus) => entries.filter((e) => e.application.status === status);
  const closedEntries = CLOSED.flatMap(byStatus);
  const visibleEntries = activeTab === 'closed' ? closedEntries : byStatus(activeTab);
  const tabs: Tab[] = [...FUNNEL, 'closed'];

  return (
    <div className="tracker-page">
      <div className="tracker-tabs">
        {tabs.map((tab) => {
          const count = tab === 'closed' ? closedEntries.length : byStatus(tab).length;
          return (
            <button
              key={tab}
              type="button"
              className={`tracker-tab${activeTab === tab ? ' active' : ''}`}
              onClick={() => setActiveTab(tab)}
            >
              {TAB_LABELS[tab]} <span className="tracker-tab-count">{count}</span>
            </button>
          );
        })}
      </div>

      <div className="tracker-list">
        {visibleEntries.length === 0 && <p className="tracker-empty">Nessuna offerta in questa scheda.</p>}
        {visibleEntries.map((entry) => (
          <TrackerCard
            key={entry.application.id}
            entry={entry}
            showStatusLabel={activeTab === 'closed'}
            onStatusChange={changeStatus}
            analyzing={analyzing}
            onAnalyze={analyzeJob}
            onOpenChat={() => setChattingWith(entry)}
          />
        ))}
      </div>

      {diff && <DiffModal title={diff.title} sections={diff.sections} onClose={() => setDiff(null)} />}
      {applyPreview && (
        <ApplyPreviewModal
          company={applyPreview.company}
          report={applyPreview.report}
          applicationId={applyPreview.applicationId}
          onClose={() => setApplyPreview(null)}
        />
      )}

      {viewingEmail && (
        <ApplyEmailModal
          company={viewingEmail.company}
          subject={viewingEmail.subject}
          body={viewingEmail.body}
          recipientEmail={viewingEmail.recipientEmail}
          onClose={() => setViewingEmail(null)}
        />
      )}

      {chattingWith && (
        <ChatModal
          applicationId={chattingWith.application.id}
          company={chattingWith.job.company}
          applyAnalysis={chattingWith.applyAnalysis}
          contact={chattingWith.contact}
          onClose={() => setChattingWith(null)}
          onOpenDiff={setDiff}
          onOpenApplyPreview={setApplyPreview}
          onOpenEmail={setViewingEmail}
        />
      )}
    </div>
  );
}

interface CardProps {
  entry: ApplicationEntry;
  showStatusLabel: boolean;
  onStatusChange: (id: string, status: ApplicationStatus) => void;
  analyzing: Set<string>;
  onAnalyze: (jobId: string) => void;
  onOpenChat: () => void;
}

/**
 * Lean by design (docs/superpowers/specs/2026-08-07-tracker-tabs-redesign-design.md):
 * company/title/badge/status only. Tailoring, "Trova contatto", and the
 * apply-preview/apply-email actions all moved into ChatModal — opening the
 * chat is now the only way to reach them, so this card is just the entry
 * point plus the status control.
 */
function TrackerCard({ entry, showStatusLabel, onStatusChange, analyzing, onAnalyze, onOpenChat }: CardProps) {
  const { application, job, applyAnalysis } = entry;
  return (
    <div className="tracker-card">
      <div className="tracker-card-header">
        <strong className="tracker-card-company">{job.company}</strong>
        {applyAnalysis && (
          <span
            className={`apply-mode-badge apply-mode-${applyAnalysis.mode}`}
            title={applyAnalysis.hasCaptcha ? 'Richiede di risolvere un CAPTCHA' : applyAnalysis.requiresLogin ? 'Richiede un account/login' : undefined}
          >
            {MODE_BADGE[applyAnalysis.mode].emoji} {MODE_BADGE[applyAnalysis.mode].label}
          </span>
        )}
      </div>
      <a className="tracker-card-role" href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
      {showStatusLabel && <span className="tracker-card-status-label">{TAB_LABELS[application.status]}</span>}
      {application.appliedAt && (
        <span className="tracker-card-date">Candidata: {new Date(application.appliedAt).toLocaleDateString()}</span>
      )}
      <button type="button" className="link-btn tracker-action-btn" onClick={onOpenChat}>
        💬 Chat
      </button>
      {!applyAnalysis && (
        <button
          type="button"
          className="link-btn tracker-action-btn"
          disabled={analyzing.has(job.id)}
          onClick={() => onAnalyze(job.id)}
        >
          {analyzing.has(job.id) ? 'Analisi in corso…' : 'Analizza candidatura'}
        </button>
      )}
      <select
        className="tracker-card-select"
        value={application.status}
        onChange={(e) => onStatusChange(application.id, e.target.value as ApplicationStatus)}
      >
        {[...FUNNEL, ...CLOSED].map((s) => <option key={s} value={s}>{TAB_LABELS[s]}</option>)}
      </select>
    </div>
  );
}
