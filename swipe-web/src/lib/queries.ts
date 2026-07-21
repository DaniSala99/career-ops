import { apiFetch } from './api';
import type { ApplicationEntry, ApplicationStatus, EvaluationEntry, SwipeDirection } from './types';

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
