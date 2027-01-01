import type { Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { type INestApplication, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

export type GracefulShutdownLimits = {
  /** Cloud Run kills the container 10 s after SIGTERM; the Sentry flush comes on top of this. */
  closeMs: number;
  sentryFlushMs: number;
  /** How long a connection may stay open after the last request, for the closing handshake of a WebSocket. */
  idleConnectionMs: number;
};

const LIMITS: GracefulShutdownLimits = {
  closeMs: 8_000,
  sentryFlushMs: 1_000,
  idleConnectionMs: 500,
};

/**
 * On SIGTERM (Cloud Run stops the instance) the app takes no new connections, answers the requests in progress, runs
 * the Nest shutdown hooks and ends the process (AUT-4950). Call it before `listen()`.
 *
 * Nest's `enableShutdownHooks()` is not used: it has no time limit, waits for WebSockets whose client does not answer,
 * and ends the process by sending itself the signal again, which process 1 of a container ignores.
 *
 * Providers that requests need (database, Redis) must close in `onApplicationShutdown`. Nest calls `onModuleDestroy`
 * and `beforeApplicationShutdown` while requests are still running.
 */
export function enableGracefulShutdown(
  app: INestApplication,
  limits: GracefulShutdownLimits = LIMITS,
): void {
  const logger = new Logger('GracefulShutdown');
  const connections = trackConnections(app.getHttpServer() as Server);
  let stopping = false;

  const stop = async (signal: NodeJS.Signals): Promise<void> => {
    // A second signal changes nothing: the time limit below already ends the process.
    if (stopping) return;
    stopping = true;
    const startedAt = performance.now();
    logger.log(
      `${signal} received, finishing ${connections.openRequests()} open requests`,
    );
    connections.destroyIdleOnceClosed(limits.idleConnectionMs);

    let exitCode = 1;
    try {
      if (await settlesWithin(app.close(), limits.closeMs)) {
        exitCode = 0;
      } else {
        logger.error(
          `Shutdown not finished after ${limits.closeMs} ms, dropping ${connections.openRequests()} open requests`,
        );
      }
    } catch (error) {
      logger.error(
        'Shutdown failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
    await settlesWithin(
      Sentry.flush(limits.sentryFlushMs).catch(() => false),
      limits.sentryFlushMs,
    );
    logger.log(
      `Shutdown ended after ${Math.round(performance.now() - startedAt)} ms with exit code ${exitCode}`,
    );
    process.exit(exitCode);
  };

  for (const signal of SIGNALS) {
    process.on(signal, () => void stop(signal));
  }
}

async function settlesWithin(
  work: Promise<unknown>,
  limitMs: number,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), limitMs);
  });
  try {
    return await Promise.race([work.then(() => true), limit]);
  } finally {
    clearTimeout(timer);
  }
}

function trackConnections(server: Server) {
  const sockets = new Set<Socket>();
  const responses = new Set<ServerResponse>();

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  // Prepended: the Express handler is already registered and may answer at once.
  server.prependListener('request', (_request, response) => {
    responses.add(response);
    response.once('close', () => responses.delete(response));
  });

  return {
    openRequests: () => responses.size,
    /** `server.close()` ends idle connections but waits for a WebSocket until its client confirms the close. */
    destroyIdleOnceClosed(idleMs: number): void {
      let idleSince: number | undefined;
      setInterval(() => {
        if (server.listening || responses.size > 0) {
          idleSince = undefined;
          return;
        }
        idleSince ??= performance.now();
        if (performance.now() - idleSince < idleMs) return;
        for (const socket of sockets) socket.destroy();
      }, 50).unref();
    },
  };
}
