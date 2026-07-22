import { useEffect, useState } from 'react';
import { fetchDiscardInsights, fetchSearchProfiles, updateSearchProfile } from '../lib/queries';
import type { DiscardInsight } from '../lib/types';

interface Props {
  /** Bumped by the caller after every recorded swipe so the banner re-checks. */
  refreshKey: number;
  onGoToSettings: () => void;
}

/**
 * The feedback-loop signal itself lives server-side (swipes/insights.mjs);
 * this component only renders whatever it returns and, when there's a
 * concrete field-level action (remotePolicy / companyBlacklist), applies it
 * to the user's first active search profile on "Applica". Reasons without a
 * concrete action (salary/seniority) only offer a shortcut into Settings —
 * inventing an auto-value there (e.g. "raise salaryMin by X") would be a
 * guess this component has no basis for, unlike a literal reason→field
 * mapping.
 */
export function FeedbackBanner({ refreshKey, onGoToSettings }: Props) {
  const [insight, setInsight] = useState<DiscardInsight | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    setDismissed(false);
    fetchDiscardInsights().then(setInsight).catch(() => setInsight(null));
  }, [refreshKey]);

  if (!insight?.hasSuggestion || dismissed) return null;

  async function applySuggestion() {
    if (!insight?.action) {
      onGoToSettings();
      return;
    }
    setApplying(true);
    try {
      const profiles = await fetchSearchProfiles();
      const target = profiles.find((p) => p.isActive) ?? profiles[0];
      if (!target) {
        onGoToSettings(); // no profile yet — let the user create one there
        return;
      }
      const { field, value, addValue } = insight.action;
      if (field === 'companyBlacklist' && addValue) {
        const next = target.companyBlacklist.includes(addValue)
          ? target.companyBlacklist
          : [...target.companyBlacklist, addValue];
        await updateSearchProfile(target.id, { companyBlacklist: next });
      } else if (value) {
        await updateSearchProfile(target.id, { [field]: value } as Record<string, string>);
      }
      setDismissed(true);
    } catch (err) {
      console.error('failed to apply feedback suggestion', err);
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="feedback-banner">
      <p>{insight.message}</p>
      <div className="feedback-banner-actions">
        <button onClick={applySuggestion} disabled={applying}>
          {insight.action ? 'Applica' : 'Vai alle Impostazioni'}
        </button>
        <button className="link-btn" onClick={() => setDismissed(true)}>Ignora</button>
      </div>
    </div>
  );
}
