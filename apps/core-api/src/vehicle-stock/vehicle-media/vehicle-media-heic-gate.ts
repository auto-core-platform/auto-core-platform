/** Runs one task at a time; a limited number of further tasks wait, each for a limited time. */
export function createSingleSlotGate({
  maxWaiting,
  maxWaitMs,
  busyError,
}: {
  maxWaiting: number;
  maxWaitMs: number;
  busyError: () => Error;
}): <T>(task: () => Promise<T>) => Promise<T> {
  let running = false;
  const waiting: Array<() => void> = [];

  const acquire = (): Promise<void> => {
    if (!running) {
      running = true;
      return Promise.resolve();
    }
    if (waiting.length >= maxWaiting) return Promise.reject(busyError());
    return new Promise((resolve, reject) => {
      const grant = (): void => {
        clearTimeout(timeout);
        resolve();
      };
      const timeout = setTimeout(() => {
        waiting.splice(waiting.indexOf(grant), 1);
        reject(busyError());
      }, maxWaitMs);
      waiting.push(grant);
    });
  };

  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else running = false;
  };

  return async (task) => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}
