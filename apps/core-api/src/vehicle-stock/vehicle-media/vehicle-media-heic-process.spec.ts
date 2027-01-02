import * as childProcess from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fork } = childProcess;
const children: childProcess.ChildProcess[] = [];
let execPath: string | undefined;
let errorEvents = 0;

/** The real `fork`; it records the process and can be given a program that does not exist. */
vi.doMock('node:child_process', () => ({
  ...childProcess,
  fork: (file: string, args: string[], options: childProcess.ForkOptions) => {
    const child = fork(file, args, {
      ...options,
      ...(execPath && { execPath }),
    });
    children.push(child);
    // Counted here and not with a listener: a listener would hide that the converter has none.
    const emit = child.emit.bind(child) as (...args: unknown[]) => boolean;
    child.emit = (...args: unknown[]) => {
      if (args[0] === 'error') errorEvents += 1;
      return emit(...args);
    };
    return child;
  },
}));

const { convertHeicToJpeg } = await import('./vehicle-media-heic.js');
const heicFixture = new URL('./fixtures/red-64x48.heic', import.meta.url);

describe('HEIC conversion process', () => {
  beforeEach(() => {
    children.length = 0;
    execPath = undefined;
    errorEvents = 0;
  });

  it('answers a failed start as unreadable, survives its second error and frees the slot', async () => {
    const heic = await readFile(heicFixture);
    execPath = '/acp-no-such-program';

    await expect(convertHeicToJpeg(heic)).rejects.toMatchObject({
      response: { code: 'VEHICLE_PHOTO_UNREADABLE' },
    });
    // An error event without a listener would end the API; here it fails the test.
    while (errorEvents < 2) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    execPath = undefined;
    await expect(convertHeicToJpeg(heic)).resolves.toBeInstanceOf(Buffer);
  }, 30_000);

  it('answers only after the process has ended', async () => {
    await convertHeicToJpeg(await readFile(heicFixture));

    expect(children).toHaveLength(1);
    expect(children[0].signalCode ?? children[0].exitCode).not.toBeNull();
  }, 30_000);
});
