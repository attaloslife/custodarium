export class ArchiveError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

export class ArchiveSecurityError extends ArchiveError {
  constructor(message: string) {
    super('ARCHIVE_SECURITY', message);
    this.name = 'ArchiveSecurityError';
  }
}

export class ArchiveValidationError extends ArchiveError {
  constructor(message: string) {
    super('ARCHIVE_VALIDATION', message);
    this.name = 'ArchiveValidationError';
  }
}

export function describeArchiveError(error: unknown): string {
  if (error instanceof ArchiveError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Archive operation failed.';
}
