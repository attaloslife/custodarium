import type { ProductRecord } from '../database';

export class CaptureValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaptureValidationError';
  }
}

export class DuplicateProductError extends Error {
  readonly existingProduct: ProductRecord;

  constructor(existingProduct: ProductRecord) {
    super(`This product already exists in your library: ${existingProduct.name}`);
    this.name = 'DuplicateProductError';
    this.existingProduct = existingProduct;
  }
}

export class MediaPermissionError extends Error {
  readonly origins: string[];

  constructor(origins: string[]) {
    super('Permission to fetch the selected media origins was not granted.');
    this.name = 'MediaPermissionError';
    this.origins = origins;
  }
}

export class AssetFetchError extends Error {
  readonly url: string;
  readonly kind: 'image' | 'document';

  constructor(url: string, kind: 'image' | 'document', message: string) {
    super(message);
    this.name = 'AssetFetchError';
    this.url = url;
    this.kind = kind;
  }
}

export interface AssetFetchFailure {
  url: string;
  kind: 'image' | 'document';
  message: string;
}

export class AssetFetchAggregateError extends Error {
  readonly failures: AssetFetchFailure[];

  constructor(failures: AssetFetchFailure[]) {
    super(
      `${failures.length} selected media item${failures.length === 1 ? '' : 's'} could not be downloaded.`,
    );
    this.name = 'AssetFetchAggregateError';
    this.failures = failures;
  }
}
