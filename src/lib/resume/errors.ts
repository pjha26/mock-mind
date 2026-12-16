const resumeErrorStatus = {
  NOT_OWNER: 403,
  MODE_NOT_RESUME: 403,
  FLAG_OFF: 403,
  ALREADY_STARTED: 409,
  NO_CONSENT: 400,
  FILE_TOO_LARGE: 413,
  TOO_MANY_PAGES: 413,
  NOT_A_PDF: 415,
  UNREADABLE_OR_SCANNED: 422,
  TEXT_TOO_LONG: 413,
  EXTRACTION_FAILED: 422,
  TOO_FEW_TOPICS: 422,
  RATE_LIMITED: 429,
  EXPIRED_OR_MISSING: 404,
} as const;

export class ResumeError extends Error {
  readonly status: number;

  constructor(readonly code: keyof typeof resumeErrorStatus) {
    super(code);
    this.status = resumeErrorStatus[code];
  }
}
