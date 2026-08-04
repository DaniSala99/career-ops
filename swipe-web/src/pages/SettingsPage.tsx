import { useEffect, useRef, useState } from 'react';
import {
  createSearchProfile,
  deleteSearchProfile,
  fetchMe,
  fetchSearchProfiles,
  updateMe,
  updateSearchProfile,
  uploadCanonicalCv,
  uploadCanonicalCvPdf,
  uploadCanonicalCvZip,
  uploadCanonicalCoverLetter,
  uploadCanonicalCoverLetterZip,
  uploadCanonicalCoverLetterPdf,
  fetchApplicantProfile,
  updateApplicantProfile,
  fetchLlmCredentials,
  saveLlmCredential,
  deleteLlmCredential,
  type LlmCredentialSummary,
} from '../lib/queries';
import type { ApplicantProfile, CustomAnswer } from '../lib/queries';
import { TagListEditor } from '../components/TagListEditor';
import { ApiError } from '../lib/api';
import type { LlmProvider, SearchProfile, UserSettings } from '../lib/types';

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

const PROVIDER_LABELS: Record<LlmProvider, string> = {
  anthropic_hosted: 'Anthropic (incluso nel servizio)',
  anthropic: 'Anthropic — la mia chiave',
  gemini: 'Google Gemini',
  openai_compatible: 'OpenAI o endpoint compatibile (incl. Ollama locale)',
};

const BYOK_PROVIDERS: LlmCredentialSummary['provider'][] = ['anthropic', 'gemini', 'openai_compatible'];

/**
 * Multi-LLM bring-your-own-key (D7.2 confirmed by the user, D10 in
 * server/DECISIONS.md). One card per BYOK provider: saving credentials and
 * activating that provider are deliberately separate actions — a user can
 * save a key without switching to it yet, and switching back to a
 * previously-saved provider needs no re-entry (server/README.md's
 * modules/llm).
 */
function LlmCredentialForm({
  provider, summary, isActive, onSaved, onActivate, onDeleted,
}: {
  provider: LlmCredentialSummary['provider'];
  summary: LlmCredentialSummary | null;
  isActive: boolean;
  onSaved: () => void;
  onActivate: () => void;
  onDeleted: () => void;
}) {
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(summary?.baseUrl ?? '');
  const [economyModel, setEconomyModel] = useState(summary?.economyModel ?? '');
  const [premiumModel, setPremiumModel] = useState(summary?.premiumModel ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await saveLlmCredential(provider, {
        apiKey: apiKey || undefined,
        baseUrl: baseUrl || undefined,
        economyModel: economyModel || undefined,
        premiumModel: premiumModel || undefined,
      });
      setApiKey('');
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setSaving(false);
    }
  }

  async function del() {
    await deleteLlmCredential(provider);
    onDeleted();
  }

  return (
    <div className="llm-provider-card">
      <div className="llm-provider-header">
        <strong>{PROVIDER_LABELS[provider]}</strong>
        {isActive && <span className="llm-active-badge">Attivo</span>}
      </div>
      <label className="settings-field">
        Chiave API {summary?.hasApiKey && '(già salvata — lascia vuoto per non cambiarla)'}
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={summary?.hasApiKey ? '••••••••' : provider === 'openai_compatible' ? 'opzionale per endpoint senza autenticazione' : ''}
        />
      </label>
      {provider === 'openai_compatible' && (
        <label className="settings-field">
          Endpoint personalizzato
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="es. Ollama locale: http://localhost:11434/v1 — vuoto = API OpenAI reale"
          />
        </label>
      )}
      <div className="llm-model-row">
        <label className="settings-field">
          Modello economy
          <input type="text" value={economyModel} onChange={(e) => setEconomyModel(e.target.value)} placeholder="default del provider" />
        </label>
        <label className="settings-field">
          Modello premium
          <input type="text" value={premiumModel} onChange={(e) => setPremiumModel(e.target.value)} placeholder="default del provider" />
        </label>
      </div>
      {error && <p className="tailor-error">{error}</p>}
      <div className="llm-provider-actions">
        <button type="button" className="link-btn" disabled={saving} onClick={save}>{saving ? 'Salvo…' : 'Salva'}</button>
        {summary && (
          <button type="button" className="link-btn" onClick={onActivate} disabled={isActive}>
            Usa questo provider
          </button>
        )}
        {summary && <button type="button" className="link-btn" onClick={del}>Elimina</button>}
      </div>
    </div>
  );
}

function LlmSection() {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [credentials, setCredentials] = useState<LlmCredentialSummary[] | null>(null);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reload() {
    fetchMe().then(setSettings).catch(() => {});
    fetchLlmCredentials().then(setCredentials).catch(() => setCredentials([]));
  }
  useEffect(reload, []);

  async function activate(provider: LlmProvider) {
    setSwitching(true);
    setError(null);
    try {
      const updated = await updateMe({ llmProvider: provider });
      setSettings(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setSwitching(false);
    }
  }

  if (!settings || credentials === null) return <p className="loading">Caricamento…</p>;

  return (
    <div className="settings-section">
      <h3>LLM</h3>
      <p className="cover-letter-form-hint">
        Di default usi Anthropic incluso nel servizio. Puoi portare la tua chiave per Anthropic o
        Gemini, o puntare a un endpoint compatibile con OpenAI (incluso un Ollama locale).
      </p>
      <div className="llm-provider-card">
        <div className="llm-provider-header">
          <strong>{PROVIDER_LABELS.anthropic_hosted}</strong>
          {settings.llmProvider === 'anthropic_hosted' && <span className="llm-active-badge">Attivo</span>}
        </div>
        <div className="llm-provider-actions">
          <button
            type="button"
            className="link-btn"
            disabled={switching || settings.llmProvider === 'anthropic_hosted'}
            onClick={() => activate('anthropic_hosted')}
          >
            Usa questo provider
          </button>
        </div>
      </div>
      {BYOK_PROVIDERS.map((provider) => (
        <LlmCredentialForm
          key={provider}
          provider={provider}
          summary={credentials.find((c) => c.provider === provider) ?? null}
          isActive={settings.llmProvider === provider}
          onSaved={reload}
          onActivate={() => activate(provider)}
          onDeleted={reload}
        />
      ))}
      {error && <p className="tailor-error">{error}</p>}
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

/**
 * Fase 6, D8 (server/DECISIONS.md): the system never authors a CV or cover
 * letter from scratch — the user uploads their OWN .tex CV / LaTeX
 * cover-letter bundle once here, and the Tracker's per-application actions
 * tailor it in place (patch the extracted prose slots only, never
 * preamble/layout — see server/README.md's modules/tailor).
 */
function DocumentsSection() {
  const [cvInfo, setCvInfo] = useState<{ family: string; slotCount: number } | null>(null);
  const [cvError, setCvError] = useState<string | null>(null);
  const [cvUploading, setCvUploading] = useState(false);
  const cvInputRef = useRef<HTMLInputElement>(null);

  // Roadmap Fase 6.3's path (a): a ready-made PDF with nothing to tailor —
  // an alternative to the .tex upload above, not a supplement to it (the
  // backend treats whichever canonical CV was uploaded most recently as
  // THE canonical one, see server/README.md's modules/tailor).
  const [cvPdfInfo, setCvPdfInfo] = useState<{ createdAt: string } | null>(null);
  const [cvPdfError, setCvPdfError] = useState<string | null>(null);
  const [cvPdfUploading, setCvPdfUploading] = useState(false);
  const cvPdfInputRef = useRef<HTMLInputElement>(null);

  const [cvZipInfo, setCvZipInfo] = useState<{ family: string; slotCount: number; assetCount: number } | null>(null);
  const [cvZipError, setCvZipError] = useState<string | null>(null);
  const [cvZipUploading, setCvZipUploading] = useState(false);
  const cvZipInputRef = useRef<HTMLInputElement>(null);

  const [letterInfo, setLetterInfo] = useState<{ files: string[] } | null>(null);
  const [letterError, setLetterError] = useState<string | null>(null);
  const [letterUploading, setLetterUploading] = useState(false);
  const mainInputRef = useRef<HTMLInputElement>(null);
  const infoInputRef = useRef<HTMLInputElement>(null);
  const bodyInputRef = useRef<HTMLInputElement>(null);

  const [letterZipInfo, setLetterZipInfo] = useState<{ files: string[] } | null>(null);
  const [letterZipError, setLetterZipError] = useState<string | null>(null);
  const [letterZipUploading, setLetterZipUploading] = useState(false);
  const letterZipInputRef = useRef<HTMLInputElement>(null);

  const [letterPdfInfo, setLetterPdfInfo] = useState<{ createdAt: string } | null>(null);
  const [letterPdfError, setLetterPdfError] = useState<string | null>(null);
  const [letterPdfUploading, setLetterPdfUploading] = useState(false);
  const letterPdfInputRef = useRef<HTMLInputElement>(null);

  async function handleCvUpload() {
    const file = cvInputRef.current?.files?.[0];
    if (!file) return;
    setCvUploading(true);
    setCvError(null);
    try {
      const result = await uploadCanonicalCv(file);
      setCvInfo({ family: result.family, slotCount: result.slotCount });
      setCvPdfInfo(null); // this upload is now the canonical CV, not the PDF
      setCvZipInfo(null); // ...nor the zip project
    } catch (err) {
      setCvError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setCvUploading(false);
    }
  }

  async function handleCvPdfUpload() {
    const file = cvPdfInputRef.current?.files?.[0];
    if (!file) return;
    setCvPdfUploading(true);
    setCvPdfError(null);
    try {
      const result = await uploadCanonicalCvPdf(file);
      setCvPdfInfo({ createdAt: result.createdAt });
      setCvInfo(null); // this upload is now the canonical CV, not the .tex
      setCvZipInfo(null); // ...nor the zip project
    } catch (err) {
      setCvPdfError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setCvPdfUploading(false);
    }
  }

  async function handleCvZipUpload() {
    const file = cvZipInputRef.current?.files?.[0];
    if (!file) return;
    setCvZipUploading(true);
    setCvZipError(null);
    try {
      const result = await uploadCanonicalCvZip(file);
      setCvZipInfo({ family: result.family, slotCount: result.slotCount, assetCount: result.assetCount ?? 0 });
      setCvInfo(null); // this upload is now the canonical CV
      setCvPdfInfo(null);
    } catch (err) {
      setCvZipError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setCvZipUploading(false);
    }
  }

  async function handleLetterUpload() {
    const main = mainInputRef.current?.files?.[0];
    const info = infoInputRef.current?.files?.[0];
    const body = bodyInputRef.current?.files?.[0];
    if (!main || !info || !body) {
      setLetterError('Servono tutti e tre i file: main.tex, info.tex, body.tex');
      return;
    }
    setLetterUploading(true);
    setLetterError(null);
    try {
      const result = await uploadCanonicalCoverLetter(main, info, body);
      setLetterInfo({ files: result.files });
      setLetterZipInfo(null); // this upload is now the canonical cover letter, not the zip
      setLetterPdfInfo(null); // ...nor the PDF
    } catch (err) {
      setLetterError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setLetterUploading(false);
    }
  }

  async function handleLetterZipUpload() {
    const file = letterZipInputRef.current?.files?.[0];
    if (!file) return;
    setLetterZipUploading(true);
    setLetterZipError(null);
    try {
      const result = await uploadCanonicalCoverLetterZip(file);
      setLetterZipInfo({ files: result.files });
      setLetterInfo(null);
      setLetterPdfInfo(null);
    } catch (err) {
      setLetterZipError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setLetterZipUploading(false);
    }
  }

  async function handleLetterPdfUpload() {
    const file = letterPdfInputRef.current?.files?.[0];
    if (!file) return;
    setLetterPdfUploading(true);
    setLetterPdfError(null);
    try {
      const result = await uploadCanonicalCoverLetterPdf(file);
      setLetterPdfInfo({ createdAt: result.createdAt });
      setLetterInfo(null);
      setLetterZipInfo(null);
    } catch (err) {
      setLetterPdfError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setLetterPdfUploading(false);
    }
  }

  return (
    <div className="settings-section">
      <h3>Documenti</h3>
      <p className="settings-hint">
        Il sistema non genera mai un CV o una cover letter da zero: carica i tuoi file già scritti,
        verranno adattati in place (solo contenuto, mai struttura/preambolo) per ogni candidatura.
      </p>

      <div className="documents-upload">
        <strong>CV (.tex)</strong>
        <p className="settings-hint">Layout supportati: resumeSubheading, tabularx-itemize, LuxSleek-CV. Verrà adattato per ogni candidatura.</p>
        <input type="file" accept=".tex" ref={cvInputRef} />
        <button type="button" className="link-btn" disabled={cvUploading} onClick={handleCvUpload}>
          {cvUploading ? 'Carico…' : 'Carica CV'}
        </button>
        {cvInfo && <p className="saved-note">Caricato ✓ — layout {cvInfo.family}, {cvInfo.slotCount} sezioni modificabili</p>}
        {cvError && <p className="tailor-error">{cvError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Oppure: CV già pronto (PDF)</strong>
        <p className="settings-hint">
          Nessun tailoring possibile su un PDF — verrà allegato così com'è a ogni candidatura.
          Sostituisce il CV .tex sopra come documento canonico (vale l'ultimo caricato).
        </p>
        <input type="file" accept="application/pdf" ref={cvPdfInputRef} />
        <button type="button" className="link-btn" disabled={cvPdfUploading} onClick={handleCvPdfUpload}>
          {cvPdfUploading ? 'Carico…' : 'Carica PDF'}
        </button>
        {cvPdfInfo && <p className="saved-note">Caricato ✓ — usato così com'è, nessun tailoring</p>}
        {cvPdfError && <p className="tailor-error">{cvPdfError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Oppure: progetto CV completo (.zip)</strong>
        <p className="settings-hint">
          Uno zip con il tuo .tex e gli asset che usa (immagini, .cls, font). Deve contenere
          esattamente un file .tex; tutto il resto viene copiato accanto ad esso ad ogni
          candidatura, così i riferimenti relativi funzionano in compilazione.
        </p>
        <input type="file" accept=".zip" ref={cvZipInputRef} />
        <button type="button" className="link-btn" disabled={cvZipUploading} onClick={handleCvZipUpload}>
          {cvZipUploading ? 'Carico…' : 'Carica zip'}
        </button>
        {cvZipInfo && (
          <p className="saved-note">
            Caricato ✓ — layout {cvZipInfo.family}, {cvZipInfo.slotCount} sezioni modificabili, {cvZipInfo.assetCount} asset
          </p>
        )}
        {cvZipError && <p className="tailor-error">{cvZipError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Cover letter (main.tex + info.tex + body.tex)</strong>
        <div className="documents-upload-fields">
          <label>main.tex <input type="file" accept=".tex" ref={mainInputRef} /></label>
          <label>info.tex <input type="file" accept=".tex" ref={infoInputRef} /></label>
          <label>body.tex <input type="file" accept=".tex" ref={bodyInputRef} /></label>
        </div>
        <button type="button" className="link-btn" disabled={letterUploading} onClick={handleLetterUpload}>
          {letterUploading ? 'Carico…' : 'Carica cover letter'}
        </button>
        {letterInfo && <p className="saved-note">Caricato ✓ — {letterInfo.files.join(', ')}</p>}
        {letterError && <p className="tailor-error">{letterError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Oppure: progetto cover letter completo (.zip)</strong>
        <p className="settings-hint">
          Uno zip con main.tex, info.tex, body.tex e qualsiasi asset (es. una firma). Stesso
          risultato dei tre file separati sopra, in un unico upload.
        </p>
        <input type="file" accept=".zip" ref={letterZipInputRef} />
        <button type="button" className="link-btn" disabled={letterZipUploading} onClick={handleLetterZipUpload}>
          {letterZipUploading ? 'Carico…' : 'Carica zip'}
        </button>
        {letterZipInfo && <p className="saved-note">Caricato ✓ — {letterZipInfo.files.join(', ')}</p>}
        {letterZipError && <p className="tailor-error">{letterZipError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Oppure: cover letter già pronta (PDF)</strong>
        <p className="settings-hint">
          Nessuna personalizzazione per candidatura possibile su un PDF — verrà allegato così
          com'è ad ogni candidatura. Sostituisce il bundle sopra come documento canonico (vale
          l'ultimo caricato).
        </p>
        <input type="file" accept="application/pdf" ref={letterPdfInputRef} />
        <button type="button" className="link-btn" disabled={letterPdfUploading} onClick={handleLetterPdfUpload}>
          {letterPdfUploading ? 'Carico…' : 'Carica PDF'}
        </button>
        {letterPdfInfo && <p className="saved-note">Caricato ✓ — usato così com'è, nessuna personalizzazione</p>}
        {letterPdfError && <p className="tailor-error">{letterPdfError}</p>}
      </div>
    </div>
  );
}

/**
 * Fase 7 (one-click apply), D9 in server/DECISIONS.md: the form-filling data
 * modules/apply needs, maintained entirely by the user — never LLM-written.
 * `customAnswers` is a list of (substring pattern -> standing answer) pairs;
 * the pattern is matched case-insensitively against a real form field's
 * label, so a stored "why anthropic" answer is only ever used verbatim, not
 * generated on the fly.
 */
function ApplicantProfileSection() {
  const [profile, setProfile] = useState<ApplicantProfile | null>(null);
  const [saved, setSaved] = useState(false);
  const [newPattern, setNewPattern] = useState('');
  const [newAnswer, setNewAnswer] = useState('');

  useEffect(() => { fetchApplicantProfile().then(setProfile).catch(() => setProfile(null)); }, []);

  if (!profile) return <p className="loading">Caricamento…</p>;

  async function save(patch: Partial<Omit<ApplicantProfile, 'userId' | 'customAnswers'>>) {
    const next = { ...profile!, ...patch };
    setProfile(next);
    const result = await updateApplicantProfile(patch);
    setProfile(result);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function addCustomAnswer() {
    if (!newPattern.trim() || !newAnswer.trim()) return;
    const next: CustomAnswer[] = [...profile!.customAnswers, { questionPattern: newPattern.trim(), answer: newAnswer.trim() }];
    const result = await updateApplicantProfile({ customAnswers: next });
    setProfile(result);
    setNewPattern('');
    setNewAnswer('');
  }

  async function removeCustomAnswer(index: number) {
    const next = profile!.customAnswers.filter((_, i) => i !== index);
    const result = await updateApplicantProfile({ customAnswers: next });
    setProfile(result);
  }

  return (
    <div className="settings-section">
      <h3>Profilo candidatura</h3>
      <p className="settings-hint">
        Usato solo per compilare automaticamente i campi noti di un modulo di candidatura reale
        (Fase 7) — mai generato da un modello, solo copiato da qui. Un campo senza corrispondenza
        resta vuoto e va completato a mano nella revisione.
      </p>
      <div className="settings-field">
        <label>Telefono</label>
        <input value={profile.phone ?? ''} onChange={(e) => save({ phone: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>LinkedIn</label>
        <input value={profile.linkedinUrl ?? ''} onChange={(e) => save({ linkedinUrl: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>GitHub</label>
        <input value={profile.githubUrl ?? ''} onChange={(e) => save({ githubUrl: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>Portfolio</label>
        <input value={profile.portfolioUrl ?? ''} onChange={(e) => save({ portfolioUrl: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>Località</label>
        <input value={profile.location ?? ''} onChange={(e) => save({ location: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>Permesso di lavoro / sponsorship</label>
        <input value={profile.workAuthorization ?? ''} onChange={(e) => save({ workAuthorization: e.target.value || null })} />
      </div>
      <div className="settings-field">
        <label>Preavviso (giorni)</label>
        <input
          type="number"
          value={profile.noticePeriodDays ?? ''}
          onChange={(e) => save({ noticePeriodDays: e.target.value === '' ? null : Number(e.target.value) })}
        />
      </div>
      {saved && <span className="saved-note">Salvato ✓</span>}

      <h4>Risposte standard</h4>
      <p className="settings-hint">
        Per domande aperte ricorrenti ("Why {'{'}Company{'}'}?", ecc.) — il pattern è confrontato
        (sottostringa, case-insensitive) con l'etichetta reale del campo.
      </p>
      {profile.customAnswers.map((c, i) => (
        <div key={i} className="custom-answer-row">
          <strong>{c.questionPattern}</strong>
          <span>{c.answer}</span>
          <button type="button" className="link-btn" onClick={() => removeCustomAnswer(i)}>Rimuovi</button>
        </div>
      ))}
      <div className="custom-answer-form">
        <input placeholder="Pattern (es. 'why anthropic')" value={newPattern} onChange={(e) => setNewPattern(e.target.value)} />
        <textarea placeholder="Risposta standard" value={newAnswer} onChange={(e) => setNewAnswer(e.target.value)} rows={2} />
        <button type="button" className="link-btn" onClick={addCustomAnswer}>+ Aggiungi</button>
      </div>
    </div>
  );
}

export function SettingsPage() {
  return (
    <div className="settings-page">
      <UserPrefsForm />
      <LlmSection />
      <DocumentsSection />
      <ApplicantProfileSection />
      <SearchProfilesSection />
    </div>
  );
}
