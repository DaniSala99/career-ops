import { useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useTransform } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { stripScoreSummary } from '../lib/report';
import type { EvaluationEntry, SwipeDirection } from '../lib/types';

const SWIPE_X_THRESHOLD = 120;
const SWIPE_UP_THRESHOLD = 100;

interface Props {
  entry: EvaluationEntry;
  isTop: boolean;
  zIndex: number;
  onDecide: (direction: SwipeDirection) => void;
}

export function SwipeCard({ entry, isTop, zIndex, onDecide }: Props) {
  const { evaluation, job } = entry;
  const [flipped, setFlipped] = useState(false);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-15, 15]);
  const likeOpacity = useTransform(x, [20, SWIPE_X_THRESHOLD], [0, 1]);
  const nopeOpacity = useTransform(x, [-SWIPE_X_THRESHOLD, -20], [1, 0]);
  const superOpacity = useTransform(y, [-SWIPE_UP_THRESHOLD, -20], [1, 0]);

  function handleDragEnd(_: unknown, info: { offset: { x: number; y: number } }) {
    if (info.offset.y < -SWIPE_UP_THRESHOLD) {
      onDecide('up');
    } else if (info.offset.x > SWIPE_X_THRESHOLD) {
      onDecide('right');
    } else if (info.offset.x < -SWIPE_X_THRESHOLD) {
      onDecide('left');
    }
    // Otherwise framer-motion's dragConstraints/dragElastic snaps it back —
    // no explicit reset needed.
  }

  // onTap (not onClick) is framer-motion's own gesture recognizer, distinct
  // from `drag` — it only fires for a genuine tap (no meaningful pointer
  // movement), so it coexists with the drag gesture on the same element
  // instead of firing on every drag release.
  function handleTap() {
    if (!isTop) return;
    setFlipped((f) => !f);
  }

  return (
    <motion.div
      className="swipe-card"
      // All cards share `position: absolute; inset: 0` (see index.css), so
      // without an explicit z-index they stack in DOM order — meaning the
      // peeking cards *behind* the top one (rendered after it, isTop=false,
      // drag disabled) would visually paint OVER it and swallow every
      // pointer event, leaving the actually-draggable card completely
      // unreachable. Confirmed as a real bug via a live drag test (mouse
      // events landed on a non-draggable card and produced no swipe at all),
      // not a hypothetical — this is the fix.
      style={{ x, y, rotate, zIndex }}
      // Disabled while flipped: dragging the card away while reading the
      // detail view is disorienting — tap again to flip back, then swipe.
      drag={isTop && !flipped}
      dragElastic={0.6}
      onDragEnd={handleDragEnd}
      onTap={handleTap}
      initial={{ scale: 0.95, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', stiffness: 300, damping: 25 }}
    >
      {isTop && !flipped && (
        <>
          <motion.div className="badge badge-like" style={{ opacity: likeOpacity }}>MI INTERESSA</motion.div>
          <motion.div className="badge badge-nope" style={{ opacity: nopeOpacity }}>SCARTA</motion.div>
          <motion.div className="badge badge-super" style={{ opacity: superOpacity }}>SUPER</motion.div>
        </>
      )}

      <AnimatePresence mode="wait">
        {flipped ? (
          <motion.div key="back" className="card-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="card-back-header">
              <strong>{job.company} — {job.title}</strong>
              <span className="card-tap-hint">Tocca per tornare indietro</span>
            </div>
            <div className="card-back-body">
              {evaluation.reportMarkdown ? (
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {stripScoreSummary(evaluation.reportMarkdown)}
                </ReactMarkdown>
              ) : (
                <p>Nessun dettaglio disponibile per questa valutazione.</p>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.div key="front" className="card-front" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="card-score">{evaluation.score}<span>/5</span></div>
            <h2 className="card-title">{job.title}</h2>
            <p className="card-company">{job.company}{job.location ? ` — ${job.location}` : ''}</p>
            {job.legitimacyTier && <p className="card-legitimacy">Legittimità: {job.legitimacyTier}</p>}
            <a className="card-link" href={job.url} target="_blank" rel="noreferrer" onPointerDown={(e) => e.stopPropagation()}>
              Vedi l'offerta ↗
            </a>
            <p className="card-tap-hint">Tocca per i dettagli</p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
