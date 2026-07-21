import { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { SwipeCard } from '../components/SwipeCard';
import { fetchTopEvaluations, recordSwipe } from '../lib/queries';
import type { EvaluationEntry, SwipeDirection } from '../lib/types';

// Only 3 cards are ever mounted (top + two peeking behind) — cheap to render,
// and it's the only depth the stack visual needs.
const VISIBLE_DEPTH = 3;

export function SwipePage() {
  const [deck, setDeck] = useState<EvaluationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchTopEvaluations(10)
      .then(setDeck)
      .catch((err) => setError(err.message));
  }, []);

  async function handleDecide(entry: EvaluationEntry, direction: SwipeDirection) {
    // Optimistic: drop the card immediately, reconcile with the server after.
    setDeck((current) => (current ?? []).filter((e) => e.evaluation.jobId !== entry.evaluation.jobId));

    try {
      // The server itself tracks a right/up swipe as an application
      // (swipes/repo.mjs's createSwipe) — centralized there instead of here,
      // so this app and the digest's one-click link produce the same
      // outcome for the same gesture (see server/DECISIONS.md D5).
      await recordSwipe(entry.evaluation.jobId, direction);
    } catch (err) {
      console.error('swipe failed to record', err);
    }
  }

  if (error) return <p className="error">Errore nel caricare le offerte: {error}</p>;
  if (deck === null) return <p className="loading">Caricamento…</p>;
  if (deck.length === 0) {
    return <p className="empty">Nessuna nuova offerta da valutare oggi. Torna più tardi.</p>;
  }

  const visible = deck.slice(0, VISIBLE_DEPTH);

  return (
    <div className="swipe-page">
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
