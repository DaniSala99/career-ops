// Mirrors server/src/db/schema.mjs field-for-field for the subset this app
// reads/writes. Kept hand-written rather than generated: the server has no
// OpenAPI/schema-export step yet, and duplicating a handful of shapes is
// cheaper than building one for a single consumer.

export interface Job {
  id: string;
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  url: string;
  descriptionRaw: string | null;
  isLive: boolean;
  legitimacyTier: string | null;
}

export interface Evaluation {
  id: string;
  userId: string;
  jobId: string;
  score: string; // numeric column, comes through as a string (see evaluations-repo.mjs)
  scoreBreakdown: unknown;
  reportMarkdown: string | null;
  model: string | null;
  tier: 'economy' | 'standard' | 'premium';
  costUsd: string | null;
  createdAt: string;
}

export interface EvaluationEntry {
  evaluation: Evaluation;
  job: Job;
}

export type SwipeDirection = 'left' | 'right' | 'up' | 'save';

export type ApplicationStatus =
  | 'evaluated' | 'applied' | 'responded' | 'interview'
  | 'offer' | 'rejected' | 'discarded' | 'skip' | 'hired';

export interface Application {
  id: string;
  userId: string;
  jobId: string;
  evaluationId: string | null;
  status: ApplicationStatus;
  appliedAt: string | null;
  via: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationEntry {
  application: Application;
  job: Job;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}
