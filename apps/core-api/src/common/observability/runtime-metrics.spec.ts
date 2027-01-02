import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createServer,
  get,
  type RequestListener,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { Pool } from 'pg';
import {
  getSharedRuntimePool,
  resetSharedRuntimePool,
} from '../../prisma/shared-pg-pool.js';
import { fillImageDecodeSlot } from '../media/image-decode-slot.spec.support.js';
import { attachRuntimeMetrics, logRuntimeStart } from './runtime-metrics.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function blockFor(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

describe('runtime metrics', () => {
  let server: Server;
  let lines: Record<string, number | string>[];
  const logger = {
    log: (line: string) => void lines.push(JSON.parse(line)),
  };

  /** The handler is registered first, as Nest does it. */
  async function start(handler: RequestListener, windowMs: number) {
    server = createServer(handler);
    attachRuntimeMetrics(server, logger, windowMs);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
  }

  function request(path = '/'): Promise<void> {
    const { port } = server.address() as AddressInfo;
    return new Promise((resolve, reject) => {
      get({ port, path, host: '127.0.0.1', agent: false }, (response) => {
        response.resume().on('end', resolve);
      }).on('error', reject);
    });
  }

  beforeEach(() => {
    lines = [];
  });

  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve) ?? resolve(null));
  });

  it('reports a handler that blocks the event loop at once', async () => {
    await start((_request, response) => {
      blockFor(200);
      response.end();
    }, 100);

    await request();
    await pause(50);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      type: 'runtime_metrics',
      requests: 1,
      maxInFlight: 1,
      poolMaxWaiting: 0,
      imageSlotMaxWaiting: 0,
    });
    expect(lines[0].loopDelayMaxMs).toBeGreaterThanOrEqual(150);
    expect(lines[0].heapUsedPeakMb).toBeGreaterThan(0);
    expect(lines[0].rssPeakSinceStartMb).toBeGreaterThan(0);
  });

  it('does not count the pause between two requests', async () => {
    await start((_request, response) => response.end(), 500);

    await request();
    await pause(700);
    expect(lines).toEqual([]);
    await request();
    await pause(50);

    expect(lines).toHaveLength(1);
    expect(lines[0].requests).toBe(2);
    expect(lines[0].windowMs).toBeGreaterThanOrEqual(700);
    expect(lines[0].activeMs).toBeLessThan(500);
    expect(lines[0].loopDelayMaxMs).toBeLessThan(500);
  });

  it('writes a line while a long request is still open and starts a new window', async () => {
    let finish!: () => void;
    await start((_request, response) => {
      finish = () => response.end();
    }, 60);

    const open = request();
    while (lines.length < 2) await pause(10);
    finish();
    await open;

    expect(lines[0]).toMatchObject({ requests: 1, maxInFlight: 1 });
    expect(lines[1]).toMatchObject({ requests: 0, maxInFlight: 1 });
  });

  it('reports who waited for a connection or for the image slot', async () => {
    const databaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgresql://direct:5432/core';
    const waiting = vi
      .spyOn(Pool.prototype, 'waitingCount', 'get')
      .mockReturnValue(3);
    const release = fillImageDecodeSlot();
    try {
      getSharedRuntimePool();
      await start((_request, response) => response.end(), 0);
      await request();
      await pause(50);

      expect(lines[0]).toMatchObject({
        poolMaxWaiting: 3,
        imageSlotMaxWaiting: 8,
      });
    } finally {
      await release();
      waiting.mockRestore();
      await resetSharedRuntimePool();
      if (databaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = databaseUrl;
    }
  });

  it('stops sampling when the client aborts', async () => {
    let received!: () => void;
    const arrived = new Promise<void>((resolve) => (received = resolve));
    await start(() => received(), 100);

    const { port } = server.address() as AddressInfo;
    const client = get({ port, host: '127.0.0.1', agent: false });
    client.on('error', () => undefined);
    await arrived;
    client.destroy();
    await pause(50);
    const written = lines.length;
    await pause(300);

    expect(lines).toHaveLength(written);
  });

  it('writes one line about the start', () => {
    logRuntimeStart({ modulesLoadedMs: 10.4, appCreatedMs: 20.6 }, logger);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      type: 'runtime_start',
      node: process.version,
      modulesLoadedMs: 10,
      appCreatedMs: 21,
    });
    expect(lines[0].heapLimitMb).toBeGreaterThan(0);
    expect(lines[0].rssMb).toBeGreaterThan(0);
  });
});
