import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import {
  createSingleSlot,
  imageDecodeSlot,
  withImageDecodeSlot,
} from './image-decode-slot.js';
import {
  fillImageDecodeSlot,
  largePhoto,
} from './image-decode-slot.spec.support.js';

const slot = (maxWaiting = 1, maxWaitMs = 10_000) =>
  createSingleSlot({
    maxWaiting: { heic: maxWaiting, photo: maxWaiting },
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

describe('single slot', () => {
  it('starts a second conversion only after the first has ended', async () => {
    const { run } = slot();
    const first = deferred();
    const started: string[] = [];

    const one = run('heic', async () => {
      started.push('one');
      await first.promise;
    });
    const two = run('photo', async () => {
      started.push('two');
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toEqual(['one']);

    first.resolve();
    await Promise.all([one, two]);
    expect(started).toEqual(['one', 'two']);
  });

  it('refuses a conversion when the waiting line is full', async () => {
    const { run } = slot(0);
    const first = deferred();
    const one = run('heic', () => first.promise);

    await expect(run('heic', async () => undefined)).rejects.toThrow('busy');

    first.resolve();
    await one;
  });

  it('counts the waiting line per kind', async () => {
    const { run, waitingCount } = slot(1);
    const first = deferred();
    const running = run('heic', () => first.promise);
    const heic = run('heic', async () => 'heic');
    const photo = run('photo', async () => 'photo');

    expect(waitingCount()).toBe(2);
    await expect(run('heic', async () => undefined)).rejects.toThrow('busy');

    first.resolve();
    await running;
    await expect(Promise.all([heic, photo])).resolves.toEqual([
      'heic',
      'photo',
    ]);
    expect(waitingCount()).toBe(0);
  });

  it('gives up after the wait limit and stays usable', async () => {
    const { run } = slot(1, 5);
    const first = deferred();
    const one = run('heic', () => first.promise);

    await expect(run('heic', async () => undefined)).rejects.toThrow('busy');

    first.resolve();
    await one;
    await expect(run('heic', async () => 'next')).resolves.toBe('next');
  });

  it('frees the slot when a conversion fails', async () => {
    const { run } = slot();
    await expect(
      run('heic', () => Promise.reject(new Error('broken file'))),
    ).rejects.toThrow('broken file');
    await expect(run('heic', async () => 'next')).resolves.toBe('next');
  });

  describe('shared wait', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Lets `run` wait `ms` for another task and then run for `taskMs`. */
    async function waitAndRun(
      { run }: ReturnType<typeof slot>,
      ms: number,
      taskMs = 0,
    ) {
      const other = deferred();
      const running = run('heic', () => other.promise);
      const waited = run('photo', async () => {
        vi.advanceTimersByTime(taskMs);
        return 'decoded';
      });
      waited.catch(() => undefined);
      vi.advanceTimersByTime(ms);
      other.resolve();
      await running;
      return waited;
    }

    it('adds up the waits of one request, but not the time of its own tasks', async () => {
      const single = slot(1, 100);
      const answers = single.shareWait(async () => [
        await waitAndRun(single, 60, 500),
        await waitAndRun(single, 30),
        await waitAndRun(single, 20).catch((error: Error) => error.message),
      ]);

      await expect(answers).resolves.toEqual(['decoded', 'decoded', 'busy']);
    });

    it('still runs a task at once when the limit is used up and the slot is free', async () => {
      const single = slot(1, 100);
      const answer = single.shareWait(async () => {
        await expect(waitAndRun(single, 100)).rejects.toThrow('busy');
        await expect(waitAndRun(single, 0)).rejects.toThrow('busy');
        return single.run('photo', async () => 'free');
      });

      await expect(answer).resolves.toBe('free');
    });

    it('gives each wait its own limit without it', async () => {
      const single = slot(1, 100);
      await expect(waitAndRun(single, 60)).resolves.toBe('decoded');
      await expect(waitAndRun(single, 60)).resolves.toBe('decoded');
    });
  });
});

describe('withImageDecodeSlot', () => {
  it('lets a large photo wait for a running HEIC conversion', async () => {
    const conversion = deferred();
    const heic = imageDecodeSlot.run('heic', () => conversion.promise);
    const decode = vi.fn(async () => 'decoded');

    const photo = withImageDecodeSlot(await largePhoto(), decode);
    while (imageDecodeSlot.waitingCount() === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(decode).not.toHaveBeenCalled();

    conversion.resolve();
    await heic;
    await expect(photo).resolves.toBe('decoded');
  });

  it('refuses a large photo with 503 while small and unreadable ones go on', async () => {
    const small = await sharp({
      create: { width: 2048, height: 1536, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer();
    const large = await largePhoto();
    const release = fillImageDecodeSlot();
    const decode = async () => 'decoded';

    try {
      await expect(withImageDecodeSlot(large, decode)).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
      await expect(withImageDecodeSlot(small, decode)).resolves.toBe('decoded');
      await expect(
        withImageDecodeSlot(Buffer.from('no picture'), decode),
      ).resolves.toBe('decoded');
    } finally {
      await release();
    }
  });
});
