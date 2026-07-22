// Reason codes match server/src/modules/swipes/insights.mjs's REASON_COPY keys
// — keep the two in sync by hand (no shared schema/OpenAPI step yet, same
// trade-off already accepted in lib/types.ts's own header comment).
const REASONS: Array<{ code: string; label: string }> = [
  { code: 'seniority', label: 'Livello (junior/senior)' },
  { code: 'location', label: 'Località' },
  { code: 'salary', label: 'Stipendio' },
  { code: 'company', label: 'Azienda' },
  { code: 'other', label: 'Altro' },
];

interface Props {
  onPick: (reason: string) => void;
  onSkip: () => void;
}

/**
 * Asked "ogni tanto, non sempre" (roadmap Fase 4.3) — SwipePage decides the
 * cadence, this component only renders the picker when told to. Skipping is
 * always an option: a reason is a courtesy the user gives the feedback loop,
 * never a requirement to complete a discard.
 */
export function ReasonPicker({ onPick, onSkip }: Props) {
  return (
    <div className="reason-picker-overlay">
      <div className="reason-picker">
        <p>Perché hai scartato questa offerta?</p>
        <div className="reason-picker-options">
          {REASONS.map((r) => (
            <button key={r.code} onClick={() => onPick(r.code)}>{r.label}</button>
          ))}
        </div>
        <button className="link-btn" onClick={onSkip}>Salta</button>
      </div>
    </div>
  );
}
