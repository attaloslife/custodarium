import { describe, expect, it } from 'vitest';
import {
  acquireLock,
  withAvailableLock,
  type LockManagerLike,
} from '../src/archive/opfs-locks';

function createFakeLocks(): {
  locks: LockManagerLike;
  active: Set<string>;
} {
  const active = new Set<string>();
  const locks: LockManagerLike = {
    async request(name, options, callback) {
      if (options.ifAvailable && active.has(name)) {
        return callback(null);
      }
      active.add(name);
      try {
        return await callback({ name });
      } finally {
        active.delete(name);
      }
    },
  };
  return { locks, active };
}

describe('OPFS Web Lock helpers', () => {
  it('returns null/false when the Web Locks API is unavailable', async () => {
    expect(await acquireLock(null, 'lock')).toBeNull();
    let called = false;
    expect(
      await withAvailableLock(null, 'lock', async () => {
        called = true;
      }),
    ).toBe(false);
    expect(called).toBe(false);
  });

  it('holds a lock until the returned release function is called', async () => {
    const { locks, active } = createFakeLocks();
    const release = await acquireLock(locks, 'custodarium-test-lock');
    expect(release).toBeTypeOf('function');
    expect(active.has('custodarium-test-lock')).toBe(true);

    let cleanedWhileActive = false;
    expect(
      await withAvailableLock(locks, 'custodarium-test-lock', async () => {
        cleanedWhileActive = true;
      }),
    ).toBe(false);
    expect(cleanedWhileActive).toBe(false);

    release?.();
    await Promise.resolve();
    expect(active.has('custodarium-test-lock')).toBe(false);

    let cleanedAfterRelease = false;
    expect(
      await withAvailableLock(locks, 'custodarium-test-lock', async () => {
        cleanedAfterRelease = true;
      }),
    ).toBe(true);
    expect(cleanedAfterRelease).toBe(true);
    expect(active.has('custodarium-test-lock')).toBe(false);
  });

  it('only runs stale-cleanup actions for available locks and releases afterwards', async () => {
    const { locks, active } = createFakeLocks();
    let actions = 0;
    expect(
      await withAvailableLock(locks, 'stale-file', async () => {
        actions += 1;
      }),
    ).toBe(true);
    expect(actions).toBe(1);
    expect(active.size).toBe(0);
  });
});
