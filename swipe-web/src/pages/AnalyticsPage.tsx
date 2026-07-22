import { useEffect, useState } from 'react';
import { fetchAnalyticsSummary } from '../lib/queries';
import type { AnalyticsSummary, ApplicationStatus, SwipeDirection } from '../lib/types';

// Same funnel grouping as TrackerPage's kanban — evaluate→applied→responded→
// interview→offer→hired reads as progress, so it gets the ordinal blue ramp;
// closed outcomes aren't part of "how far did it get" and are left out of
// this chart rather than force-fit onto the same 6-step ramp.
const FUNNEL: ApplicationStatus[] = ['evaluated', 'applied', 'responded', 'interview', 'offer', 'hired'];
const FUNNEL_LABELS: Record<ApplicationStatus, string> = {
  evaluated: 'Valutate', applied: 'Candidate', responded: 'Risposte',
  interview: 'Colloquio', offer: 'Offerta', hired: 'Assunto',
  rejected: 'Rifiutate', discarded: 'Scartate', skip: 'Skip',
};
const FUNNEL_COLORS = ['--funnel-1', '--funnel-2', '--funnel-3', '--funnel-4', '--funnel-5', '--funnel-6'];

const SWIPE_DIRECTIONS: SwipeDirection[] = ['right', 'up', 'left', 'save'];
const SWIPE_LABELS: Record<SwipeDirection, string> = {
  right: 'Mi interessa', up: 'Super', left: 'Scarta', save: 'Salvate',
};
const SWIPE_COLORS: Record<SwipeDirection, string> = {
  right: 'var(--like)', up: 'var(--super)', left: 'var(--nope)', save: 'var(--save)',
};

function BarChart({ title, rows }: { title: string; rows: Array<{ label: string; value: number; color: string }> }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bar-chart">
      <h3>{title}</h3>
      {rows.map((r) => (
        <div className="bar-row" key={r.label}>
          <span className="bar-row-label">{r.label}</span>
          <span className="bar-row-track">
            <span className="bar-row-fill" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} />
          </span>
          <span className="bar-row-value">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function AnalyticsPage() {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchAnalyticsSummary().then(setSummary).catch((err) => setError(err.message));
  }, []);

  if (error) return <p className="error">Errore nel caricare le statistiche: {error}</p>;
  if (summary === null) return <p className="loading">Caricamento…</p>;

  const funnelRows = FUNNEL.map((status, i) => ({
    label: FUNNEL_LABELS[status],
    value: summary.applications.byStatus[status] ?? 0,
    color: `var(${FUNNEL_COLORS[i]})`,
  }));
  const swipeRows = SWIPE_DIRECTIONS.map((d) => ({
    label: SWIPE_LABELS[d],
    value: summary.swipes.byDirection[d] ?? 0,
    color: SWIPE_COLORS[d],
  }));

  return (
    <div className="analytics-page">
      <div className="stat-tiles">
        <div className="stat-tile">
          <div className="stat-tile-value">{summary.evaluations.total}</div>
          <div className="stat-tile-label">Offerte valutate</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile-value">{summary.evaluations.avgScore !== null ? summary.evaluations.avgScore.toFixed(1) : '—'}</div>
          <div className="stat-tile-label">Score medio</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile-value">{summary.applications.total}</div>
          <div className="stat-tile-label">Application tracciate</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile-value">{summary.swipes.total}</div>
          <div className="stat-tile-label">Swipe totali</div>
        </div>
      </div>

      <BarChart title="Funnel per stato" rows={funnelRows} />
      <BarChart title="Esiti dello swipe" rows={swipeRows} />
    </div>
  );
}
