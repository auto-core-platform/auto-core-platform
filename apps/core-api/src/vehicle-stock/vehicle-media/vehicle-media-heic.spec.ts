import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { imageDecodeSlot } from '../../common/media/image-decode-slot.js';
import {
  convertHeicToJpeg,
  stopProcess,
  watchProcessMemory,
} from './vehicle-media-heic.js';

const heicFixture = new URL('./fixtures/red-64x48.heic', import.meta.url);

describe('convertHeicToJpeg', () => {
  it('waits while a large photo is being decoded', async () => {
    const heic = await readFile(heicFixture);
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    const photo = imageDecodeSlot.run('photo', () => opened);

    const conversion = convertHeicToJpeg(heic);
    try {
      expect(imageDecodeSlot.waitingCount()).toBe(1);
    } finally {
      open();
    }

    await photo;
    expect((await sharp(await conversion).metadata()).format).toBe('jpeg');
  }, 30_000);

  it('limits the longest edge, so the next decode does not wait again', async () => {
    const jpeg = await convertHeicToJpeg(await readFile(heicFixture), 32);
    await expect(sharp(jpeg).metadata()).resolves.toMatchObject({
      width: 32,
      height: 24,
    });
  }, 30_000);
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

describe('stopProcess', () => {
  it('waits until the process is gone, and returns for one that already ended', async () => {
    const child = spawn(process.execPath, [
      '-e',
      'setInterval(() => {}, 1000)',
    ]);
    expect(child.signalCode).toBeNull();

    await stopProcess(child);
    expect(child.signalCode).toBe('SIGKILL');

    await stopProcess(child);
  });

  it('returns for a process that could not be started', async () => {
    const child = spawn('acp-no-such-program');
    child.on('error', () => undefined);

    await expect(stopProcess(child)).resolves.toBeUndefined();
  });
});
