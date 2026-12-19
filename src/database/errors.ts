export class DatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseError';
  }
}

export class NotFoundError extends DatabaseError {
  constructor(entity: string, id: string) {
    super(`${entity} not found: ${id}`);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends DatabaseError {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class DuplicateError extends DatabaseError {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateError';
  }
}

export class GalleryLimitError extends DatabaseError {
  constructor(limit: number) {
    super(`Gallery image limit reached (maximum ${limit} images per product).`);
    this.name = 'GalleryLimitError';
  }
}

export async function withUnwrappedErrors<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    const inner = (error as { inner?: unknown } | null)?.inner;
    if (inner instanceof DatabaseError) {
      throw inner;
    }
    throw error;
  }
}
