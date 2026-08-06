import { useEffect, useState } from 'react';
import {
  fetchApplications, updateApplicationStatus, triggerApplyAnalysis,
  tailorCvForApplication, tailorCoverLetterForApplication, downloadTailoredPdf,
  fetchCanonicalCv, fetchCanonicalCoverLetter, fetchBundleFile,
  prepareApplication, triggerApplyEmail, findContact,
} from '../lib/queries';
import type { CompileResult, ApplyPreviewReport } from '../lib/queries';
import { DiffModal } from '../components/DiffModal';
import { ApplyPreviewModal } from '../components/ApplyPreviewModal';
import { ApplyEmailModal } from '../components/ApplyEmailModal';
import { ChatModal } from '../components/ChatModal';
import { ContactModal } from '../components/ContactModal';
import type { ApplicationEntry, ApplicationStatus, ApplyAnalysisVerdict, ContactLookup } from '../lib/types';
import { ApiError } from '../lib/api';

// Forward-progressing funnel columns (roadmap Fase 4.4's kanban). Terminal
// negative outcomes (rejected/discarded/skip) are grouped into one collapsed
// "Chiuse" column instead of three more columns nobody scrolls to the right
// to see — this mirrors data/applications.md's canonical states
// (templates/states.yml) without turning the board into nine equally-weighted
// columns for what is really "still going" vs. "closed".
const FUNNEL: ApplicationStatus[] = ['evaluated', 'applied', 'responded', 'interview', 'offer', 'hired'];
const CLOSED: ApplicationStatus[] = ['rejected', 'discarded', 'skip'];

const COLUMN_LABELS: Record<ApplicationStatus, string> = {
  evaluated: 'Valutate',
  applied: 'Candidate',
  responded: 'Risposte',
  interview: 'Colloquio',
  offer: 'Offerta',
  hired: 'Assunto',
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

// Fase 6, D8 (server/DECISIONS.md): the system never authors a CV or cover
// letter from scratch. These two actions tailor the user's OWN uploaded
// documents (Settings page) in place for one application — see
// server/README.md's modules/tailor.
interface TailorOutcome {
  kind: 'cv' | 'cover_letter';
  compile: CompileResult;
  documentId: string;
  content?: string | null; // populated for 'cv' (the patched .tex) — null for a path-(a) PDF-as-is result; cover-letter content is fetched on demand for the diff view
  droppedSlots?: { id: string; reason: string }[]; // 'cv' only — slots the budget-retry loop couldn't fit, left unpatched
  // false only when the canonical CV is a path-(a) PDF-as-is upload (no
  // prose to tailor, no LLM call) — see server/README.md's modules/tailor.
  tailored?: boolean;
  reason?: string;
}

interface DiffSection { label: string; oldText: string; newText: string; }
interface DiffState { title: string; sections: DiffSection[]; }

export function TrackerPage() {
  const [entries, setEntries] = useState<ApplicationEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closedOpen, setClosedOpen] = useState(false);
  const [dragOverColumn, setDragOverColumn] = useState<ApplicationStatus | null>(null);
  const [analyzing, setAnalyzing] = useState<Set<string>>(new Set());
  const [tailoring, setTailoring] = useState<Set<string>>(new Set()); // keyed "{applicationId}:{kind}"
  const [tailorErrors, setTailorErrors] = useState<Record<string, string>>({});
  const [tailorResults, setTailorResults] = useState<Record<string, TailorOutcome>>({});
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [diffLoading, setDiffLoading] = useState<string | null>(null); // key of the row currently loading a diff
  const [applyPreparing, setApplyPreparing] = useState<Set<string>>(new Set());
  const [applyErrors, setApplyErrors] = useState<Record<string, string>>({});
  const [applyPreview, setApplyPreview] = useState<{ applicationId: string; company: string; report: ApplyPreviewReport } | null>(null);
  const [generatingEmail, setGeneratingEmail] = useState<Set<string>>(new Set());
  const [emailErrors, setEmailErrors] = useState<Record<string, string>>({});
  const [viewingEmail, setViewingEmail] = useState<{ company: string; subject: string; body: string; recipientEmail: string } | null>(null);
  const [chattingWith, setChattingWith] = useState<{ applicationId: string; company: string } | null>(null);
  const [findingContact, setFindingContact] = useState<Set<string>>(new Set());
  const [contactErrors, setContactErrors] = useState<Record<string, string>>({});
  // Populated directly from the POST /contacts/:id response that produced it
  // — NOT derived from `entries`, which can be stale (the list reload from
  // some other action, or none at all yet). This is what makes the modal
  // show the CURRENT click's fresh result instead of a delayed/stale one,
  // and also fixes "Aggiorna contatto" re-showing a cached prior contact.
  const [foundContact, setFoundContact] = useState<{ applicationId: string; contact: ContactLookup } | null>(null);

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

  async function runTailor(applicationId: string, kind: 'cv' | 'cover_letter') {
    const key = `${applicationId}:${kind}`;
    setTailoring((current) => new Set(current).add(key));
    setTailorErrors((current) => { const next = { ...current }; delete next[key]; return next; });
    try {
      const result = kind === 'cv'
        ? await tailorCvForApplication(applicationId)
        : await tailorCoverLetterForApplication(applicationId);
      const cvResult = kind === 'cv' ? (result as Awaited<ReturnType<typeof tailorCvForApplication>>) : null;
      setTailorResults((current) => ({
        ...current,
        [key]: {
          kind,
          compile: result.compile,
          documentId: result.document.id,
          content: cvResult?.document.content,
          droppedSlots: cvResult?.droppedSlots,
          tailored: result.tailored,
          reason: result.reason,
        },
      }));
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Errore imprevisto';
      setTailorErrors((current) => ({ ...current, [key]: message }));
    } finally {
      setTailoring((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  async function openDiff(applicationId: string, kind: 'cv' | 'cover_letter', company: string) {
    const key = `${applicationId}:${kind}`;
    const result = tailorResults[key];
    if (!result) return;
    setDiffLoading(key);
    try {
      if (kind === 'cv') {
        const canonical = await fetchCanonicalCv();
        if (canonical.format === 'pdf_uploaded') {
          // No text to diff — this branch shouldn't be reachable (the diff
          // button is hidden for a tailored:false result), but stay honest
          // rather than showing an empty/misleading diff if it ever is.
          setTailorErrors((current) => ({ ...current, [key]: 'CV canonico è un PDF caricato così com\'è — nessun testo da confrontare' }));
          return;
        }
        setDiff({
          title: `CV — ${company}`,
          sections: [{ label: 'CV (.tex)', oldText: canonical.content, newText: result.content ?? '' }],
        });
      } else {
        const canonical = await fetchCanonicalCoverLetter();
        if (canonical.format === 'pdf_uploaded') {
          // Same defensive case as the CV branch above — the diff button is
          // hidden for a tailored:false result, so this shouldn't normally
          // be reachable, but stay honest rather than crash on missing
          // infoTex/bodyTex if it ever is.
          setTailorErrors((current) => ({ ...current, [key]: 'Cover letter canonica è un PDF caricato così com\'è — nessun testo da confrontare' }));
          return;
        }
        const [tailoredInfo, tailoredBody] = await Promise.all([
          fetchBundleFile(applicationId, result.documentId, 'info.tex'),
          fetchBundleFile(applicationId, result.documentId, 'body.tex'),
        ]);
        setDiff({
          title: `Cover letter — ${company}`,
          sections: [
            { label: 'info.tex', oldText: canonical.infoTex, newText: tailoredInfo },
            { label: 'body.tex', oldText: canonical.bodyTex, newText: tailoredBody },
          ],
        });
      }
    } catch (err) {
      setTailorErrors((current) => ({ ...current, [key]: err instanceof ApiError ? err.message : 'Errore nel caricare le differenze' }));
    } finally {
      setDiffLoading(null);
    }
  }

  async function runPrepareApplication(applicationId: string, company: string) {
    setApplyPreparing((current) => new Set(current).add(applicationId));
    setApplyErrors((current) => { const next = { ...current }; delete next[applicationId]; return next; });
    try {
      const { report } = await prepareApplication(applicationId);
      setApplyPreview({ applicationId, company, report });
    } catch (err) {
      setApplyErrors((current) => ({ ...current, [applicationId]: err instanceof ApiError ? err.message : 'Errore imprevisto' }));
    } finally {
      setApplyPreparing((current) => {
        const next = new Set(current);
        next.delete(applicationId);
        return next;
      });
    }
  }

  async function generateApplyEmail(applicationId: string, company: string) {
    setGeneratingEmail((current) => new Set(current).add(applicationId));
    setEmailErrors((current) => { const next = { ...current }; delete next[applicationId]; return next; });
    try {
      const draft = await triggerApplyEmail(applicationId);
      setViewingEmail({ company, subject: draft.subject, body: draft.body, recipientEmail: draft.recipientEmail });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Errore imprevisto';
      setEmailErrors((current) => ({ ...current, [applicationId]: message }));
    } finally {
      setGeneratingEmail((current) => {
        const next = new Set(current);
        next.delete(applicationId);
        return next;
      });
    }
  }

  async function runFindContact(applicationId: string) {
    setFindingContact((current) => new Set(current).add(applicationId));
    setContactErrors((current) => { const next = { ...current }; delete next[applicationId]; return next; });
    try {
      const result = await findContact(applicationId);
      if (result.found && result.contact) {
        // Show THIS call's contact directly — do not wait on/derive from a
        // reload of `entries` (that was the bug: the modal's open-guard read
        // a stale `entries.contact` that hadn't refetched yet, so the first
        // successful click showed nothing).
        setFoundContact({ applicationId, contact: result.contact });
        // Still reload in the background so the kanban card's button label
        // ("Aggiorna contatto" vs "Trova contatto") and any other consumer
        // of `entries` picks up the new contact too — but the modal itself
        // no longer depends on this finishing.
        reload();
      } else {
        setContactErrors((current) => ({
          ...current,
          [applicationId]: result.reason ? `Nessun contatto trovato (${result.reason})` : 'Nessun contatto trovato',
        }));
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Errore imprevisto';
      setContactErrors((current) => ({ ...current, [applicationId]: message }));
    } finally {
      setFindingContact((current) => { const next = new Set(current); next.delete(applicationId); return next; });
    }
  }

  function handleDrop(status: ApplicationStatus) {
    // Returns the actual drop handler — must NOT call setState here itself:
    // this factory runs during render (onDrop={handleDrop(status)} below), so
    // a setState call in its own body (not in the returned closure) fires on
    // every render and re-triggers one, an infinite loop caught live via a
    // real Playwright run ("Too many re-renders").
    return (e: React.DragEvent) => {
      e.preventDefault();
      setDragOverColumn(null);
      const id = e.dataTransfer.getData('text/application-id');
      if (id) changeStatus(id, status);
    };
  }

  if (error) return <p className="error">Errore nel caricare il tracker: {error}</p>;
  if (entries === null) return <p className="loading">Caricamento…</p>;
  if (entries.length === 0) {
    return <p className="empty">Nessuna application ancora — swipa "mi interessa" su un'offerta per iniziare a tracciarla.</p>;
  }

  const byStatus = (status: ApplicationStatus) => entries.filter((e) => e.application.status === status);
  const closedCount = CLOSED.reduce((sum, s) => sum + byStatus(s).length, 0);

  return (
    <div className="kanban">
      <div className="kanban-columns">
        {FUNNEL.map((status) => (
          <KanbanColumn
            key={status}
            label={COLUMN_LABELS[status]}
            entries={byStatus(status)}
            isDragOver={dragOverColumn === status}
            onDragOver={(e) => { e.preventDefault(); setDragOverColumn(status); }}
            onDragLeave={() => setDragOverColumn(null)}
            onDrop={handleDrop(status)}
            onStatusChange={changeStatus}
            analyzing={analyzing}
            onAnalyze={analyzeJob}
            tailoring={tailoring}
            tailorErrors={tailorErrors}
            tailorResults={tailorResults}
            onTailor={runTailor}
            diffLoading={diffLoading}
            onOpenDiff={openDiff}
            applyPreparing={applyPreparing}
            applyErrors={applyErrors}
            onPrepareApplication={runPrepareApplication}
            generatingEmail={generatingEmail}
            emailErrors={emailErrors}
            onGenerateApplyEmail={generateApplyEmail}
            onOpenChat={(applicationId, company) => setChattingWith({ applicationId, company })}
            findingContact={findingContact}
            contactErrors={contactErrors}
            onFindContact={runFindContact}
          />
        ))}
      </div>

      <button className="kanban-closed-toggle" onClick={() => setClosedOpen((v) => !v)}>
        {closedOpen ? '▾' : '▸'} Chiuse ({closedCount})
      </button>
      {closedOpen && (
        <div className="kanban-columns kanban-columns-closed">
          {CLOSED.map((status) => (
            <KanbanColumn
              key={status}
              label={COLUMN_LABELS[status]}
              entries={byStatus(status)}
              isDragOver={dragOverColumn === status}
              onDragOver={(e) => { e.preventDefault(); setDragOverColumn(status); }}
              onDragLeave={() => setDragOverColumn(null)}
              onDrop={handleDrop(status)}
              onStatusChange={changeStatus}
              analyzing={analyzing}
              onAnalyze={analyzeJob}
              tailoring={tailoring}
              tailorErrors={tailorErrors}
              tailorResults={tailorResults}
              onTailor={runTailor}
              diffLoading={diffLoading}
              onOpenDiff={openDiff}
              applyPreparing={applyPreparing}
              applyErrors={applyErrors}
              onPrepareApplication={runPrepareApplication}
              generatingEmail={generatingEmail}
              emailErrors={emailErrors}
              onGenerateApplyEmail={generateApplyEmail}
              onOpenChat={(applicationId, company) => setChattingWith({ applicationId, company })}
              findingContact={findingContact}
              contactErrors={contactErrors}
              onFindContact={runFindContact}
            />
          ))}
        </div>
      )}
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

      {foundContact && (() => {
        const modalEntry = entries.find((e) => e.application.id === foundContact.applicationId);
        return (
          <ContactModal
            company={modalEntry?.job.company ?? ''}
            contact={foundContact.contact}
            onClose={() => setFoundContact(null)}
          />
        );
      })()}

      {chattingWith && (
        <ChatModal
          applicationId={chattingWith.applicationId}
          company={chattingWith.company}
          onClose={() => setChattingWith(null)}
        />
      )}
    </div>
  );
}

interface ColumnProps {
  label: string;
  entries: ApplicationEntry[];
  isDragOver: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onStatusChange: (id: string, status: ApplicationStatus) => void;
  analyzing: Set<string>;
  onAnalyze: (jobId: string) => void;
  tailoring: Set<string>;
  tailorErrors: Record<string, string>;
  tailorResults: Record<string, TailorOutcome>;
  onTailor: (applicationId: string, kind: 'cv' | 'cover_letter') => void;
  diffLoading: string | null;
  onOpenDiff: (applicationId: string, kind: 'cv' | 'cover_letter', company: string) => void;
  applyPreparing: Set<string>;
  applyErrors: Record<string, string>;
  onPrepareApplication: (applicationId: string, company: string) => void;
  generatingEmail: Set<string>;
  emailErrors: Record<string, string>;
  onGenerateApplyEmail: (applicationId: string, company: string) => void;
  onOpenChat: (applicationId: string, company: string) => void;
  findingContact: Set<string>;
  contactErrors: Record<string, string>;
  onFindContact: (applicationId: string) => void;
}

function KanbanColumn({
  label, entries, isDragOver, onDragOver, onDragLeave, onDrop, onStatusChange,
  analyzing, onAnalyze, tailoring, tailorErrors, tailorResults, onTailor, diffLoading, onOpenDiff,
  applyPreparing, applyErrors, onPrepareApplication,
  generatingEmail, emailErrors, onGenerateApplyEmail, onOpenChat,
  findingContact, contactErrors, onFindContact,
}: ColumnProps) {
  return (
    <div
      className={`kanban-column${isDragOver ? ' drag-over' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h3 className="kanban-column-title">{label} <span className="kanban-count">{entries.length}</span></h3>
      <div className="kanban-cards">
        {entries.map(({ application, job, applyAnalysis, contact }) => (
          <div
            key={application.id}
            className="kanban-card"
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/application-id', application.id)}
          >
            <div className="kanban-card-header">
              <strong className="kanban-card-company">{job.company}</strong>
              {applyAnalysis && (
                <span
                  className={`apply-mode-badge apply-mode-${applyAnalysis.mode}`}
                  title={applyAnalysis.hasCaptcha ? 'Richiede di risolvere un CAPTCHA' : applyAnalysis.requiresLogin ? 'Richiede un account/login' : undefined}
                >
                  {MODE_BADGE[applyAnalysis.mode].emoji} {MODE_BADGE[applyAnalysis.mode].label}
                </span>
              )}
            </div>
            <a className="kanban-card-role" href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
            <button
              type="button"
              className="link-btn kanban-analyze-btn"
              onClick={() => onOpenChat(application.id, job.company)}
            >
              💬 Chat
            </button>
            {application.appliedAt && (
              <span className="kanban-card-date">Candidata: {new Date(application.appliedAt).toLocaleDateString()}</span>
            )}
            {!applyAnalysis && (
              <button
                type="button"
                className="link-btn kanban-analyze-btn"
                disabled={analyzing.has(job.id)}
                onClick={() => onAnalyze(job.id)}
              >
                {analyzing.has(job.id) ? 'Analisi in corso…' : 'Analizza candidatura'}
              </button>
            )}
            <TailorActions
              applicationId={application.id}
              company={job.company}
              tailoring={tailoring}
              tailorErrors={tailorErrors}
              tailorResults={tailorResults}
              onTailor={onTailor}
              diffLoading={diffLoading}
              onOpenDiff={onOpenDiff}
            />
            <div className="tailor-action-row">
              <button
                type="button"
                className="link-btn"
                disabled={findingContact.has(application.id)}
                onClick={() => onFindContact(application.id)}
              >
                {findingContact.has(application.id) ? 'Cerco contatto…' : contact ? 'Aggiorna contatto' : 'Trova contatto'}
              </button>
              {contactErrors[application.id] && <span className="tailor-error">{contactErrors[application.id]}</span>}
            </div>
            {applyAnalysis?.mode === 'auto' && (
              <div className="tailor-action-row">
                <button
                  type="button"
                  className="link-btn"
                  disabled={applyPreparing.has(application.id)}
                  onClick={() => onPrepareApplication(application.id, job.company)}
                >
                  {applyPreparing.has(application.id) ? 'Compilo il modulo…' : '📋 Prepara candidatura (anteprima)'}
                </button>
                {applyErrors[application.id] && <span className="tailor-error">{applyErrors[application.id]}</span>}
              </div>
            )}
            {applyAnalysis?.mode === 'email' && (
              <>
                <button
                  type="button"
                  className="link-btn kanban-analyze-btn"
                  disabled={generatingEmail.has(application.id)}
                  onClick={() => onGenerateApplyEmail(application.id, job.company)}
                >
                  {generatingEmail.has(application.id) ? 'Genero la bozza…' : 'Genera bozza email'}
                </button>
                {emailErrors[application.id] && <span className="tailor-error">{emailErrors[application.id]}</span>}
              </>
            )}
            {/* Accessible/mobile fallback for the drag gesture — a touch
               device dragging a native draggable div between columns is
               unreliable (untested here, see swipe-web/README.md's open
               "real touch device" gap), so a select always works too. */}
            <select
              className="kanban-card-select"
              value={application.status}
              onChange={(e) => onStatusChange(application.id, e.target.value as ApplicationStatus)}
            >
              {[...FUNNEL, ...CLOSED].map((s) => <option key={s} value={s}>{COLUMN_LABELS[s]}</option>)}
            </select>
          </div>
        ))}
        {entries.length === 0 && <p className="kanban-empty">—</p>}
      </div>
    </div>
  );
}

interface TailorActionsProps {
  applicationId: string;
  company: string;
  tailoring: Set<string>;
  tailorErrors: Record<string, string>;
  tailorResults: Record<string, TailorOutcome>;
  onTailor: (applicationId: string, kind: 'cv' | 'cover_letter') => void;
  diffLoading: string | null;
  onOpenDiff: (applicationId: string, kind: 'cv' | 'cover_letter', company: string) => void;
}

const TAILOR_LABELS: Record<'cv' | 'cover_letter', string> = { cv: 'CV', cover_letter: 'Cover letter' };

/** One row per document kind (cv/cover_letter): a tailor button, then its own compile/error state — see server/DECISIONS.md D8. */
function TailorActions({
  applicationId, company, tailoring, tailorErrors, tailorResults, onTailor, diffLoading, onOpenDiff,
}: TailorActionsProps) {
  return (
    <div className="tailor-actions">
      {(['cv', 'cover_letter'] as const).map((kind) => {
        const key = `${applicationId}:${kind}`;
        const busy = tailoring.has(key);
        const result = tailorResults[key];
        const errorMsg = tailorErrors[key];
        return (
          <div key={kind} className="tailor-action-row">
            <button type="button" className="link-btn" disabled={busy} onClick={() => onTailor(applicationId, kind)}>
              {busy ? `Tailoro ${TAILOR_LABELS[kind]}…` : `Tailor ${TAILOR_LABELS[kind]}`}
            </button>
            {errorMsg && <span className="tailor-error">{errorMsg}</span>}
            {result && result.kind === kind && (
              <>
                {result.compile.compiled && result.compile.pdfDocument ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => downloadTailoredPdf(applicationId, result.compile.pdfDocument!.id, `${TAILOR_LABELS[kind]}.pdf`)}
                  >
                    ⬇️ PDF{result.compile.lengthGate?.checked && result.compile.lengthGate.valid === false ? ' (lunghezza da rivedere)' : ''}
                  </button>
                ) : (
                  <span className="tailor-error">{result.compile.error || 'Compilazione non riuscita'}</span>
                )}
                {result.tailored === false ? (
                  // Path (a), roadmap Fase 6.3: a ready-made PDF canonical CV
                  // has no prose to diff against — the diff view only applies
                  // to the tailorable .tex path.
                  <span className="tailor-hint" title={result.reason}>📎 PDF usato così com'è</span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={diffLoading === key}
                      onClick={() => onOpenDiff(applicationId, kind, company)}
                    >
                      {diffLoading === key ? 'Carico…' : '📝 Vedi differenze'}
                    </button>
                    {result.droppedSlots && result.droppedSlots.length > 0 && (
                      <span
                        className="tailor-warning"
                        title={result.droppedSlots.map((d) => d.reason).join('\n')}
                      >
                        ⚠️ {result.droppedSlots.length} {result.droppedSlots.length === 1 ? 'sezione lasciata' : 'sezioni lasciate'} invariata (budget)
                      </span>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
