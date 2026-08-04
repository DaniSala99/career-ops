import { apiFetch, API_URL, ApiError } from './api';
import type {
  AnalyticsSummary,
  ApplicationEntry,
  ApplicationStatus,
  DiscardInsight,
  EvaluationEntry,
  SearchProfile,
  SearchProfileInput,
  SwipeDirection,
  UserSettings,
} from './types';

export function fetchTopEvaluations(limit = 10): Promise<EvaluationEntry[]> {
  return apiFetch<EvaluationEntry[]>(`/evaluate?limit=${limit}`);
}

export interface PipelineRunSummary {
  candidatesFound: number;
  liveExcluded: number;
  prescoreExcluded: number;
  evaluated: number;
  budgetStopped: boolean;
  digest: { sent: boolean; reason?: string; entryCount?: number } | null;
  errors: { jobId: string | null; error: string }[];
}

// Manual "run now" — the scheduled pipeline only fires once a day at the
// user's digestHour; this calls the same server-side function immediately
// (see server/README.md's modules/pipeline routes).
export function runPipelineNow(): Promise<PipelineRunSummary> {
  return apiFetch<PipelineRunSummary>('/pipeline/run', { method: 'POST' });
}

export function recordSwipe(jobId: string, direction: SwipeDirection, reason?: string): Promise<unknown> {
  return apiFetch('/swipes', {
    method: 'POST',
    body: JSON.stringify({ jobId, direction, ...(reason ? { reason } : {}) }),
  });
}

export function fetchApplications(status?: ApplicationStatus): Promise<ApplicationEntry[]> {
  const qs = status ? `?status=${status}` : '';
  return apiFetch<ApplicationEntry[]>(`/applications${qs}`);
}

export function updateApplicationStatus(id: string, status: ApplicationStatus): Promise<unknown> {
  return apiFetch(`/applications/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function fetchDiscardInsights(): Promise<DiscardInsight> {
  return apiFetch<DiscardInsight>('/swipes/insights');
}

export function fetchAnalyticsSummary(): Promise<AnalyticsSummary> {
  return apiFetch<AnalyticsSummary>('/analytics/summary');
}

export function fetchMe(): Promise<UserSettings> {
  return apiFetch<UserSettings>('/me');
}

export function updateMe(patch: Partial<Pick<UserSettings, 'timezone' | 'spendTier' | 'digestHour' | 'digestEnabled'>>): Promise<UserSettings> {
  return apiFetch<UserSettings>('/me', { method: 'PATCH', body: JSON.stringify(patch) });
}

export function fetchSearchProfiles(): Promise<SearchProfile[]> {
  return apiFetch<SearchProfile[]>('/search-profiles');
}

export function createSearchProfile(values: SearchProfileInput): Promise<SearchProfile> {
  return apiFetch<SearchProfile>('/search-profiles', { method: 'POST', body: JSON.stringify(values) });
}

export function updateSearchProfile(id: string, patch: SearchProfileInput): Promise<SearchProfile> {
  return apiFetch<SearchProfile>(`/search-profiles/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}

export function deleteSearchProfile(id: string): Promise<unknown> {
  return apiFetch(`/search-profiles/${id}`, { method: 'DELETE' });
}

// Usually unnecessary — a right/up swipe already triggers this server-side,
// fire-and-forget (see server/README.md's modules/swipes). Exposed for the
// Tracker's manual "Analizza" action: older applications swiped before this
// feature existed have no `applyAnalysis` yet, and this re-runs it on demand.
export function triggerApplyAnalysis(jobId: string): Promise<unknown> {
  return apiFetch(`/apply-analysis/${jobId}`, { method: 'POST' });
}

// Fase 6 (document tailoring): the user uploads their OWN .tex CV / LaTeX
// cover-letter bundle once (canonical), and the system tailors it IN PLACE
// per application — it never authors a CV or cover letter from scratch (see
// server/DECISIONS.md D8). Removed the earlier from-scratch generation
// functions (triggerTailorCv/triggerRenderCv/prepareCoverLetter/
// draftCoverLetter/renderCoverLetter) since that whole approach was rejected.

export interface CanonicalCvInfo {
  id: string;
  family: string;
  slotCount: number;
  createdAt: string;
}

// Roadmap Fase 6.3's path (a): a ready-made PDF with nothing to tailor,
// stored canonical as-is (server/README.md's modules/tailor, "no prose to
// patch"). Kept separate from CanonicalCvInfo (the .tex upload response)
// since there's no family/slotCount for a PDF.
export interface CanonicalCvPdfInfo {
  id: string;
  format: 'pdf_uploaded';
  createdAt: string;
}

export type CanonicalCvDetail =
  | { id: string; format: 'latex'; content: string; family: string | null; createdAt: string }
  | { id: string; format: 'pdf_uploaded'; createdAt: string };

export interface CanonicalCoverLetterInfo {
  id: string;
  files: string[];
  createdAt: string;
}

export interface CompileResult {
  compiled: boolean;
  error?: string;
  pdfDocument?: { id: string; fileUrl: string };
  pageCount?: number;
  lengthGate?: { checked: boolean; pageCount?: number; page2ToPage1Ratio?: number; valid?: boolean; issues?: string[]; reason?: string };
}

export interface CvTailorResult {
  document: { id: string; content: string | null };
  // false only for a path-(a) PDF-as-is canonical CV (server/README.md's
  // modules/tailor) — every other field below is meaningless in that case
  // (no LLM call was made, nothing was patched).
  tailored?: boolean;
  reason?: string;
  patchedSlotCount: number;
  model?: string | null;
  costUsd?: number | null;
  budgetRetries?: number;
  droppedSlots?: { id: string; reason: string }[];
  compile: CompileResult;
}

export interface CoverLetterTailorResult {
  document: { id: string; fileUrl: string };
  infoFieldsPatched: number;
  bodyPatched: boolean;
  model?: string;
  costUsd?: number | null;
  compile: CompileResult;
}

/**
 * Uploads use raw `fetch` + `FormData`, not `apiFetch`: apiFetch always sets
 * `content-type: application/json`, which would break multipart — the
 * browser must set its own `multipart/form-data; boundary=...` header.
 */
async function uploadFormData<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { method: 'POST', body: form, credentials: 'include' });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : `upload failed with status ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return body as T;
}

export function uploadCanonicalCv(file: File): Promise<CanonicalCvInfo> {
  const form = new FormData();
  form.set('file', file);
  return uploadFormData<CanonicalCvInfo>('/tailor/cv/upload', form);
}

export function uploadCanonicalCvPdf(file: File): Promise<CanonicalCvPdfInfo> {
  const form = new FormData();
  form.set('file', file);
  return uploadFormData<CanonicalCvPdfInfo>('/tailor/cv/upload-pdf', form);
}

export function uploadCanonicalCoverLetter(main: File, info: File, body: File, extraAssets: File[] = []): Promise<CanonicalCoverLetterInfo> {
  const form = new FormData();
  form.set('main', main);
  form.set('info', info);
  form.set('body', body);
  extraAssets.forEach((asset) => form.append(asset.name, asset));
  return uploadFormData<CanonicalCoverLetterInfo>('/tailor/cover-letter/upload', form);
}

export function tailorCvForApplication(applicationId: string): Promise<CvTailorResult> {
  return apiFetch<CvTailorResult>(`/tailor/${applicationId}/cv`, { method: 'POST' });
}

export function tailorCoverLetterForApplication(applicationId: string): Promise<CoverLetterTailorResult> {
  return apiFetch<CoverLetterTailorResult>(`/tailor/${applicationId}/cover-letter`, { method: 'POST' });
}

// Diff view (roadmap's own requirement: see exactly what changed before trusting
// a tailored document) — fetches the canonical source plus the tailored bundle's
// individual files so the UI can diff them client-side (jsdiff), no new backend
// diffing logic needed.
export function fetchCanonicalCv(): Promise<CanonicalCvDetail> {
  return apiFetch('/tailor/cv/canonical');
}

export function fetchCanonicalCoverLetter(): Promise<{ id: string; infoTex: string; bodyTex: string; createdAt: string }> {
  return apiFetch('/tailor/cover-letter/canonical');
}

export async function fetchBundleFile(applicationId: string, documentId: string, filename: string): Promise<string> {
  const res = await fetch(`${API_URL}/tailor/${applicationId}/documents/${documentId}/bundle/${filename}`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, `fetch failed with status ${res.status}`);
  return res.text();
}

/**
 * Downloads a rendered PDF via an authenticated fetch (the session cookie is
 * on the API's origin, so a plain <a href> to a cross-origin URL can't be
 * trusted to carry it reliably) — fetches the bytes, then triggers a normal
 * browser download through a throwaway object URL/anchor.
 */
export async function downloadTailoredPdf(applicationId: string, documentId: string, filename: string): Promise<void> {
  const res = await fetch(`${API_URL}/tailor/${applicationId}/documents/${documentId}/file`, {
    credentials: 'include',
  });
  if (!res.ok) throw new ApiError(res.status, `download failed with status ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Fase 7 (one-click apply), scoped to "compile + preview, never submit" (see
// server/DECISIONS.md D9). The applicant profile is form-filling data the
// user maintains themselves in Settings — never LLM-written, same rule as
// D8's document tailoring applied to form answers.
export interface CustomAnswer { questionPattern: string; answer: string; }

export interface ApplicantProfile {
  userId: string;
  phone: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  location: string | null;
  workAuthorization: string | null;
  noticePeriodDays: number | null;
  customAnswers: CustomAnswer[];
}

export function fetchApplicantProfile(): Promise<ApplicantProfile> {
  return apiFetch<ApplicantProfile>('/me/applicant-profile');
}

export function updateApplicantProfile(patch: Partial<Omit<ApplicantProfile, 'userId'>>): Promise<ApplicantProfile> {
  return apiFetch<ApplicantProfile>('/me/applicant-profile', { method: 'PATCH', body: JSON.stringify(patch) });
}

export interface ApplyFieldAction {
  index: number;
  label: string;
  tag: string;
  type?: string;
  action: 'fill' | 'file' | 'skip';
  value?: string;
  reason?: string;
}

export interface ApplyPreviewReport {
  formUrl: string;
  fields: ApplyFieldAction[];
  filledCount: number;
  skippedCount: number;
}

export function prepareApplication(applicationId: string): Promise<{ documentId: string; report: ApplyPreviewReport }> {
  return apiFetch(`/apply/${applicationId}/prepare`, { method: 'POST' });
}

export function fetchApplyPreview(applicationId: string): Promise<{ documentId: string; report: ApplyPreviewReport; createdAt: string }> {
  return apiFetch(`/apply/${applicationId}`);
}

/** Fetches the filled-form screenshot as a blob URL for an <img> — same auth reasoning as downloadTailoredPdf (the cookie lives on the API's origin). Caller must URL.revokeObjectURL when done. */
export async function fetchApplyScreenshotUrl(applicationId: string): Promise<string> {
  const res = await fetch(`${API_URL}/apply/${applicationId}/screenshot`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, `screenshot fetch failed with status ${res.status}`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
