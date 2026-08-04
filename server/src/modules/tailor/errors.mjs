/**
 * Shared error types between run-cv-tailor.mjs and run-cover-letter-tailor.mjs
 * — kept in one module so both files' `throw`/`instanceof` checks (in
 * routes.mjs) refer to the exact same class, not two separately-defined
 * classes that happen to share a name.
 */

export class ApplicationNotFoundError extends Error {
  constructor(applicationId) {
    super(`application not found: ${applicationId}`);
    this.name = 'ApplicationNotFoundError';
  }
}

export class InsufficientJdError extends Error {
  constructor(jobId, length) {
    const MIN_JD_LENGTH = 200;
    super(`job ${jobId} has no usable job description (${length} chars; need >= ${MIN_JD_LENGTH}) — most scan providers return metadata only (see server/README.md's modules/scan section)`);
    this.name = 'InsufficientJdError';
  }
}

export class InvalidPdfError extends Error {
  constructor() {
    super('the uploaded file is not a valid PDF (missing the %PDF- header)');
    this.name = 'InvalidPdfError';
  }
}
