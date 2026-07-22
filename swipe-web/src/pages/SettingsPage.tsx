import { useEffect, useState } from 'react';
import {
  createSearchProfile,
  deleteSearchProfile,
  fetchMe,
  fetchSearchProfiles,
  updateMe,
  updateSearchProfile,
} from '../lib/queries';
import { TagListEditor } from '../components/TagListEditor';
import type { SearchProfile, UserSettings } from '../lib/types';

const TIMEZONES = ['UTC', 'Europe/Rome', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'];

function UserPrefsForm() {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { fetchMe().then(setSettings).catch(() => setSettings(null)); }, []);

  if (!settings) return <p className="loading">Caricamento…</p>;

  async function save(patch: Partial<UserSettings>) {
    const next = { ...settings!, ...patch };
    setSettings(next);
    const saved = await updateMe(patch);
    setSettings(saved);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="settings-section">
      <h3>Preferenze</h3>
      <div className="settings-field">
        <label>Fuso orario</label>
        <select value={settings.timezone} onChange={(e) => save({ timezone: e.target.value })}>
          {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
        </select>
      </div>
      <div className="settings-field">
        <label>Ora del digest giornaliero (locale)</label>
        <select value={settings.digestHour} onChange={(e) => save({ digestHour: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
        </select>
      </div>
      <div className="settings-field-row">
        <label>
          <input
            type="checkbox"
            checked={settings.digestEnabled}
            onChange={(e) => save({ digestEnabled: e.target.checked })}
          />
          {' '}Ricevi il digest giornaliero
        </label>
      </div>
      <div className="settings-field">
        <label>Tier di spesa LLM</label>
        <select value={settings.spendTier} onChange={(e) => save({ spendTier: e.target.value as UserSettings['spendTier'] })}>
          <option value="economy">Economy</option>
          <option value="standard">Standard</option>
          <option value="premium">Premium</option>
        </select>
      </div>
      {saved && <span className="saved-note">Salvato ✓</span>}
    </div>
  );
}

function ProfileCard({ profile, onChange, onDelete }: { profile: SearchProfile; onChange: (p: SearchProfile) => void; onDelete: () => void }) {
  const [draft, setDraft] = useState(profile);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  function patch(fields: Partial<SearchProfile>) {
    setDraft((d) => ({ ...d, ...fields }));
    setDirty(true);
  }

  async function save() {
    const result = await updateSearchProfile(profile.id, {
      titles: draft.titles,
      locations: draft.locations,
      remotePolicy: draft.remotePolicy,
      salaryMin: draft.salaryMin !== null ? Number(draft.salaryMin) : null,
      companyBlacklist: draft.companyBlacklist,
      dealBreakers: draft.dealBreakers,
      isActive: draft.isActive,
    });
    onChange(result);
    setDraft(result);
    setDirty(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="profile-card">
      <div className="profile-card-header">
        <label>
          <input type="checkbox" checked={draft.isActive} onChange={(e) => patch({ isActive: e.target.checked })} /> Attivo
        </label>
        <button className="link-btn" onClick={onDelete}>Elimina profilo</button>
      </div>

      <TagListEditor label="Titoli target" values={draft.titles} onChange={(titles) => patch({ titles })} />
      <TagListEditor label="Località" values={draft.locations} onChange={(locations) => patch({ locations })} />

      <div className="settings-field">
        <label>Politica remoto</label>
        <select value={draft.remotePolicy} onChange={(e) => patch({ remotePolicy: e.target.value })}>
          <option value="remote">Solo remoto</option>
          <option value="hybrid">Ibrido</option>
          <option value="onsite">In sede</option>
          <option value="flexible">Flessibile</option>
        </select>
      </div>

      <div className="settings-field">
        <label>Salario minimo ({draft.salaryCurrency})</label>
        <input
          type="number"
          value={draft.salaryMin ?? ''}
          onChange={(e) => patch({ salaryMin: e.target.value === '' ? null : e.target.value })}
        />
      </div>

      <TagListEditor label="Aziende in blacklist" values={draft.companyBlacklist} onChange={(companyBlacklist) => patch({ companyBlacklist })} />
      <TagListEditor label="Deal-breaker" values={draft.dealBreakers} onChange={(dealBreakers) => patch({ dealBreakers })} />

      {dirty && <button className="settings-save" onClick={save}>Salva profilo</button>}
      {saved && <span className="saved-note">Salvato ✓</span>}
    </div>
  );
}

function SearchProfilesSection() {
  const [profiles, setProfiles] = useState<SearchProfile[] | null>(null);

  function reload() {
    fetchSearchProfiles().then(setProfiles).catch(() => setProfiles([]));
  }
  useEffect(reload, []);

  async function addProfile() {
    await createSearchProfile({ titles: [], locations: [], remotePolicy: 'flexible', isActive: true });
    reload();
  }

  if (profiles === null) return <p className="loading">Caricamento…</p>;

  return (
    <div className="settings-section">
      <h3>Profili di ricerca</h3>
      {profiles.length === 0 && <p className="empty">Nessun profilo ancora.</p>}
      {profiles.map((p) => (
        <ProfileCard
          key={p.id}
          profile={p}
          onChange={(updated) => setProfiles((cur) => (cur ?? []).map((x) => (x.id === updated.id ? updated : x)))}
          onDelete={async () => { await deleteSearchProfile(p.id); reload(); }}
        />
      ))}
      <button className="settings-save" onClick={addProfile}>+ Nuovo profilo</button>
    </div>
  );
}

export function SettingsPage() {
  return (
    <div className="settings-page">
      <UserPrefsForm />
      <SearchProfilesSection />
    </div>
  );
}
