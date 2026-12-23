import { createSingleSlotGate } from './vehicle-media-heic-gate.js';
import { watchProcessMemory } from './vehicle-media-heic.js';

const gate = (maxWaiting = 1, maxWaitMs = 10_000) =>
  createSingleSlotGate({
    maxWaiting,
    maxWaitMs,
    busyError: () => new Error('busy'),
  });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('HEIC conversion gate', () => {
  it('starts a second conversion only after the first has ended', async () => {
    const run = gate();
    const first = deferred();
    const started: string[] = [];

    const one = run(async () => {
      started.push('one');
      await first.promise;
    });
    const two = run(async () => {
      started.push('two');
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toEqual(['one']);

    first.resolve();
    await Promise.all([one, two]);
    expect(started).toEqual(['one', 'two']);
  });

  it('refuses a conversion when the waiting line is full', async () => {
    const run = gate(0);
    const first = deferred();
    const one = run(() => first.promise);

    await expect(run(async () => undefined)).rejects.toThrow('busy');

    first.resolve();
    await one;
  });

  it('gives up after the wait limit and stays usable', async () => {
    const run = gate(1, 5);
    const first = deferred();
    const one = run(() => first.promise);

    await expect(run(async () => undefined)).rejects.toThrow('busy');

    first.resolve();
    await one;
    await expect(run(async () => 'next')).resolves.toBe('next');
  });

  it('frees the slot when a conversion fails', async () => {
    const run = gate();
    await expect(
      run(() => Promise.reject(new Error('broken file'))),
    ).rejects.toThrow('broken file');
    await expect(run(async () => 'next')).resolves.toBe('next');
  });
});

describe('HEIC worker memory guard', () => {
  const onLinux = process.platform === 'linux';

  it('reports a process over the limit', async () => {
    const exceeded = await new Promise<boolean>((resolve) => {
      const stop = watchProcessMemory(process.pid, onLinux ? 1 : -1, () => {
        stop();
        resolve(true);
      });
    });
    expect(exceeded).toBe(true);
  });
});
