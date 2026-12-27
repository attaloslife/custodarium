export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown) => Promise<unknown> | unknown,
  ): Promise<unknown>;
}

export function navigatorLocks(): LockManagerLike | null {
  const locks = (
    globalThis.navigator as
      | (Navigator & { locks?: LockManagerLike })
      | undefined
  )?.locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

export async function acquireLock(
  locks: LockManagerLike | null,
  lockName: string,
): Promise<(() => void) | null> {
  if (!locks) return null;
  let release: (() => void) | null = null;
  let acquired = false;
  try {
    await new Promise<void>((resolve) => {
      void locks
        .request(lockName, {}, () => {
          acquired = true;
          resolve();
          return new Promise<void>((done) => {
            release = done;
          });
        })
        .catch(() => {
          resolve();
        });
    });
  } catch {
    return null;
  }
  if (!acquired) return null;
  return () => {
    const done = release;
    release = null;
    done?.();
  };
}

export async function withAvailableLock(
  locks: LockManagerLike | null,
  lockName: string,
  action: () => Promise<void>,
): Promise<boolean> {
  if (!locks) return false;
  let ran = false;
  try {
    await locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      ran = true;
      await action();
    });
  } catch {
    return false;
  }
  return ran;
}
