import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import { Sha256Stream } from '../utils/sha256-stream';

export interface ArchiveSink {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export class MemoryArchiveSink implements ArchiveSink {
  private readonly chunks: Uint8Array[] = [];
  private closed = false;

  async write(chunk: Uint8Array): Promise<void> {
    if (this.closed) throw new Error('Archive sink is already closed.');
    this.chunks.push(chunk.slice());
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  toBlob(type = 'application/zip'): Blob {
    return new Blob(this.chunks as unknown as BlobPart[], { type });
  }
}

export interface ArchiveWriteEntry {
  path: string;
  bytes?: Uint8Array;
  blob?: Blob;
  compress?: boolean;
}

export class ZipArchiveWriter {
  private readonly zip: Zip;
  private readonly pending: Uint8Array[] = [];
  private readonly finished: Promise<void>;
  private resolveFinished: () => void = () => undefined;
  private rejectFinished: (error: Error) => void = () => undefined;
  private zipError: Error | null = null;
  private ended = false;

  constructor(private readonly sink: ArchiveSink) {
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolveFinished = resolve;
      this.rejectFinished = reject;
    });
    this.zip = new Zip((error, chunk, final) => {
      if (error) {
        this.zipError = error;
        this.rejectFinished(error);
        return;
      }
      if (chunk && chunk.byteLength > 0) {
        this.pending.push(chunk);
      }
      if (final) {
        this.resolveFinished();
      }
    });
  }

  async addBytes(path: string, bytes: Uint8Array, compress = true): Promise<void> {
    if (this.ended) throw new Error('Archive has already ended.');
    if (compress) {
      const entry = new ZipDeflate(path, { level: 6 });
      this.zip.add(entry);
      entry.push(bytes, true);
    } else {
      const entry = new ZipPassThrough(path);
      this.zip.add(entry);
      entry.push(bytes, true);
    }
    await this.flush();
  }

  async addText(path: string, text: string, compress = true): Promise<void> {
    await this.addBytes(path, strToU8(text), compress);
  }

  async addBlob(
    path: string,
    blob: Blob,
    compress = false,
    expectedSha256?: string,
  ): Promise<void> {
    if (this.ended) throw new Error('Archive has already ended.');
    if (!(blob instanceof Blob)) throw new Error(`Entry ${path} is not a Blob.`);
    const entry = compress
      ? new ZipDeflate(path, { level: 6 })
      : new ZipPassThrough(path);
    this.zip.add(entry);
    if (blob.size === 0) {
      entry.push(new Uint8Array(0), true);
      await this.flush();
      if (expectedSha256 !== undefined) {
        const digest = new Sha256Stream().digestHex();
        if (digest !== expectedSha256) {
          throw new Error(`Stored asset ${path} does not match its recorded SHA-256.`);
        }
      }
      return;
    }
    const hasher = expectedSha256 !== undefined ? new Sha256Stream() : null;
    const reader = blob.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          entry.push(new Uint8Array(0), true);
          break;
        }
        if (!value || value.byteLength === 0) continue;
        if (hasher) hasher.update(value);
        entry.push(value, false);
        await this.flush();
      }
    } finally {
      reader.releaseLock();
    }
    await this.flush();
    if (hasher && hasher.digestHex() !== expectedSha256) {
      throw new Error(`Stored asset ${path} does not match its recorded SHA-256.`);
    }
  }

  async addEntry(entry: ArchiveWriteEntry): Promise<void> {
    if (entry.bytes) {
      await this.addBytes(entry.path, entry.bytes, entry.compress ?? true);
      return;
    }
    if (entry.blob) {
      await this.addBlob(entry.path, entry.blob, entry.compress ?? false);
      return;
    }
    throw new Error(`Archive entry ${entry.path} has no content.`);
  }

  async finish(): Promise<void> {
    if (this.ended) throw new Error('Archive has already ended.');
    this.ended = true;
    try {
      this.zip.end();
      await this.finished;
      await this.flush();
      await this.sink.close();
    } catch (error) {
      this.zip.terminate();
      throw error;
    }
  }

  private async flush(): Promise<void> {
    if (this.zipError) throw this.zipError;
    while (this.pending.length > 0) {
      const chunk = this.pending.shift();
      if (chunk) await this.sink.write(chunk);
    }
    if (this.zipError) throw this.zipError;
  }
}
