import { apiFetch } from './api';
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

// Fase 6 (document tailoring) — CV-only, markdown-only for now (no LaTeX/
// HTML/PDF render yet, see server/README.md's modules/tailor). Unlike
// apply-analysis, this is NOT triggered automatically on a swipe — it calls
// a premium-tier LLM every time, a cost the user should opt into explicitly
// per application from the Tracker, not have happen silently for every like.
export interface TailoredDocument {
  id: string;
  content: string;
  model?: string;
  costUsd?: number | null;
}

export function triggerTailorCv(applicationId: string): Promise<TailoredDocument> {
  return apiFetch<TailoredDocument>(`/tailor/${applicationId}`, { method: 'POST' });
}
