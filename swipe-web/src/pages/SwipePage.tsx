import { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { SwipeCard } from '../components/SwipeCard';
import { ReasonPicker } from '../components/ReasonPicker';
import { FeedbackBanner } from '../components/FeedbackBanner';
import { fetchTopEvaluations, recordSwipe } from '../lib/queries';
import type { EvaluationEntry, SwipeDirection } from '../lib/types';

// Only 3 cards are ever mounted (top + two peeking behind) — cheap to render,
// and it's the only depth the stack visual needs.
const VISIBLE_DEPTH = 3;

// "Ogni tanto, non sempre" (roadmap Fase 4.3) — ask for a discard reason on
// every 3rd left-swipe rather than every one, so it stays a light touch
// instead of an interrogation after every "no".
const REASON_PROMPT_EVERY = 3;

interface Props {
  onGoToSettings: () => void;
}

export function SwipePage({ onGoToSettings }: Props) {
  const [deck, setDeck] = useState<EvaluationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDiscard, setPendingDiscard] = useState<EvaluationEntry | null>(null);
  const [feedbackRefreshKey, setFeedbackRefreshKey] = useState(0);
  const discardCount = useRef(0);

  useEffect(() => {
    fetchTopEvaluations(10)
      .then(setDeck)
      .catch((err) => setError(err.message));
  }, []);

  function finalizeDecision(entry: EvaluationEntry, direction: SwipeDirection, reason?: string) {
    // Optimistic: drop the card immediately, reconcile with the server after.
    setDeck((current) => (current ?? []).filter((e) => e.evaluation.jobId !== entry.evaluation.jobId));

    recordSwipe(entry.evaluation.jobId, direction, reason)
      .catch((err) => console.error('swipe failed to record', err))
      .finally(() => {
        if (direction === 'left') setFeedbackRefreshKey((k) => k + 1);
      });
  }

  function handleDecide(entry: EvaluationEntry, direction: SwipeDirection) {
    if (direction === 'left') {
      discardCount.current += 1;
      if (discardCount.current % REASON_PROMPT_EVERY === 0) {
        setPendingDiscard(entry);
        return;
      }
    }
    finalizeDecision(entry, direction);
  }

  if (error) return <p className="error">Errore nel caricare le offerte: {error}</p>;
  if (deck === null) return <p className="loading">Caricamento…</p>;
  if (deck.length === 0) {
    return (
      <div className="swipe-page">
        <FeedbackBanner refreshKey={feedbackRefreshKey} onGoToSettings={onGoToSettings} />
        <p className="empty">Nessuna nuova offerta da valutare oggi. Torna più tardi.</p>
      </div>
    );
  }

  const visible = deck.slice(0, VISIBLE_DEPTH);

  return (
    <div className="swipe-page">
      <FeedbackBanner refreshKey={feedbackRefreshKey} onGoToSettings={onGoToSettings} />

      <div className="card-stack">
        <AnimatePresence>
          {visible.map((entry, i) => (
            <SwipeCard
              key={entry.evaluation.jobId}
              entry={entry}
              isTop={i === 0}
              zIndex={visible.length - i}
              onDecide={(direction) => handleDecide(entry, direction)}
            />
          ))}
        </AnimatePresence>

        {pendingDiscard && (
          <ReasonPicker
            onPick={(reason) => {
              finalizeDecision(pendingDiscard, 'left', reason);
              setPendingDiscard(null);
            }}
            onSkip={() => {
              finalizeDecision(pendingDiscard, 'left');
              setPendingDiscard(null);
            }}
          />
        )}
      </div>

      <div className="swipe-actions">
        <button className="action-btn nope" onClick={() => handleDecide(visible[0], 'left')} aria-label="Scarta">✖</button>
        <button className="action-btn save" onClick={() => handleDecide(visible[0], 'save')} aria-label="Salva per dopo">⏱</button>
        <button className="action-btn super" onClick={() => handleDecide(visible[0], 'up')} aria-label="Super interesse">⭐</button>
        <button className="action-btn like" onClick={() => handleDecide(visible[0], 'right')} aria-label="Mi interessa">❤</button>
      </div>
    </div>
  );
}
