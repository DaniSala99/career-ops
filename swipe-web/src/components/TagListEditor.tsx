import { useState } from 'react';

interface Props {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
}

/** A small add/remove chip list — reused for titles/locations/blacklist/dealBreakers on SettingsPage. */
export function TagListEditor({ label, values, onChange }: Props) {
  const [draft, setDraft] = useState('');

  function add() {
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft('');
  }

  return (
    <div className="settings-field">
      <label>{label}</label>
      <div className="tag-list">
        {values.map((v) => (
          <span className="tag" key={v}>
            {v}
            <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Rimuovi ${v}`}>×</button>
          </span>
        ))}
      </div>
      <div className="settings-field-row">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          placeholder="Aggiungi…"
        />
        <button type="button" className="link-btn" onClick={add}>Aggiungi</button>
      </div>
    </div>
  );
}
