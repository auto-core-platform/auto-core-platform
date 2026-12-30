import type { Server } from 'node:http';
import { createHistogram, performance } from 'node:perf_hooks';
import { getHeapStatistics } from 'node:v8';
import { Logger } from '@nestjs/common';
import { sharedRuntimePoolStats } from '../../prisma/shared-pg-pool.js';
import { imageDecodeSlot } from '../media/image-decode-slot.js';

const TICK_MS = 20;
const WINDOW_MS = 60_000;

type Log = Pick<Logger, 'log'>;

const toMb = (bytes: number): number => Math.round(bytes / 1024 / 1024);

/** One line per process start. The phases are milliseconds since the process started. */
export function logRuntimeStart(
  phases: { modulesLoadedMs: number; appCreatedMs: number },
  logger: Log = new Logger('RuntimeMetrics'),
): void {
  const memory = process.memoryUsage();
  logger.log(
    JSON.stringify({
      type: 'runtime_start',
      node: process.version,
      modulesLoadedMs: Math.round(phases.modulesLoadedMs),
      appCreatedMs: Math.round(phases.appCreatedMs),
      listeningMs: Math.round(performance.now()),
      rssMb: toMb(memory.rss),
      heapUsedMb: toMb(memory.heapUsed),
      externalMb: toMb(memory.external),
      heapLimitMb: toMb(getHeapStatistics().heap_size_limit),
      // 0 or a huge number: Node sees no container limit.
      containerLimitMb: toMb(process.constrainedMemory()),
    }),
  );
}

/**
 * Logs memory, event-loop delay and waiting lines, at most once per window. Call it before `listen()`.
 *
 * It samples only while requests are in flight: Cloud Run throttles the CPU between requests, and
 * the pause would count as delay. For the same reason `monitorEventLoopDelay` does not fit here: it
 * counts the pause, or after `reset()` misses the block of a single request.
 */
export function attachRuntimeMetrics(
  server: Server,
  logger: Log = new Logger('RuntimeMetrics'),
  windowMs = WINDOW_MS,
): void {
  const loopDelay = createHistogram();
  const emptyWindow = () => ({
    startedAt: performance.now(),
    activeMs: 0,
    requests: 0,
    maxInFlight: 0,
    heapPeak: 0,
    poolMaxWaiting: 0,
    imageSlotMaxWaiting: 0,
  });
  let current: ReturnType<typeof emptyWindow> | undefined;
  let inFlight = 0;
  let lastSampleAt = 0;
  let timer: NodeJS.Timeout | undefined;

  const flush = (window: ReturnType<typeof emptyWindow>, now: number): void => {
    const memory = process.memoryUsage();
    const pool = sharedRuntimePoolStats();
    logger.log(
      JSON.stringify({
        type: 'runtime_metrics',
        windowMs: Math.round(now - window.startedAt),
        activeMs: Math.round(window.activeMs),
        requests: window.requests,
        maxInFlight: window.maxInFlight,
        rssMb: toMb(memory.rss),
        // Kibibytes, and only this process: the HEIC and Typst child processes are not included.
        rssPeakSinceStartMb: Math.round(process.resourceUsage().maxRSS / 1024),
        heapUsedPeakMb: toMb(window.heapPeak),
        externalMb: toMb(memory.external),
        loopDelayP95Ms: loopDelay.percentile(95),
        loopDelayMaxMs: loopDelay.max,
        poolTotal: pool?.total ?? 0,
        poolIdle: pool?.idle ?? 0,
        poolMaxWaiting: window.poolMaxWaiting,
        imageSlotMaxWaiting: window.imageSlotMaxWaiting,
      }),
    );
    loopDelay.reset();
  };

  const sample = (): void => {
    if (!current) return;
    const now = performance.now();
    const elapsed = now - lastSampleAt;
    lastSampleAt = now;
    current.activeMs += elapsed;
    // The histogram accepts no 0.
    loopDelay.record(Math.max(1, Math.round(elapsed - TICK_MS)));
    current.heapPeak = Math.max(
      current.heapPeak,
      getHeapStatistics().used_heap_size,
    );
    current.poolMaxWaiting = Math.max(
      current.poolMaxWaiting,
      sharedRuntimePoolStats()?.waiting ?? 0,
    );
    current.imageSlotMaxWaiting = Math.max(
      current.imageSlotMaxWaiting,
      imageDecodeSlot.waitingCount(),
    );
    if (now - current.startedAt < windowMs) return;
    flush(current, now);
    current =
      inFlight > 0 ? { ...emptyWindow(), maxInFlight: inFlight } : undefined;
  };

  // Prepended: the Express handler is already registered and may block at once.
  server.prependListener('request', (_request, response) => {
    if (inFlight === 0) {
      lastSampleAt = performance.now();
      timer = setInterval(sample, TICK_MS);
      timer.unref();
    }
    inFlight += 1;
    current ??= emptyWindow();
    current.requests += 1;
    current.maxInFlight = Math.max(current.maxInFlight, inFlight);

    response.once('close', () => {
      inFlight -= 1;
      if (inFlight > 0) return;
      clearInterval(timer);
      // A block that ends together with the last response is seen only here.
      sample();
    });
  });
}
