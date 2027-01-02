import { describe, expect, it } from 'vitest';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createConnection, type AddressInfo, type Socket } from 'node:net';
import * as httpSecurity from './http-security.js';

type UpgradeSocketErrorLogger = {
  warn(message: string): void;
};

type AttachUpgradeSocketErrorHandler = (
  server: Server,
  logger: UpgradeSocketErrorLogger,
) => void;

// Read through the module namespace so a branch without the guard reports a
// failing test instead of a compile error.
const upgradeSocketGuard = (
  httpSecurity as unknown as {
    attachUpgradeSocketErrorHandler?: AttachUpgradeSocketErrorHandler;
  }
).attachUpgradeSocketErrorHandler;

function requireUpgradeSocketGuard(): AttachUpgradeSocketErrorHandler {
  if (typeof upgradeSocketGuard !== 'function') {
    throw new Error(
      'http-security does not export attachUpgradeSocketErrorHandler',
    );
  }
  return upgradeSocketGuard;
}

const UPGRADE_PATH = '/api/not-the-socket-io-gateway';
const HEADER_MARKER = 'guard-spec-header-marker';

function createRecordingLogger() {
  const warnings: string[] = [];
  let releaseWarning: ((message: string) => void) | undefined;
  const nextWarning = new Promise<string>((resolve) => {
    releaseWarning = resolve;
  });
  const logger: UpgradeSocketErrorLogger = {
    warn(message: string) {
      warnings.push(message);
      releaseWarning?.(message);
    },
  };
  return { warnings, nextWarning, logger };
}

async function openGuardedServer(
  attachGuard: AttachUpgradeSocketErrorHandler,
  logger: UpgradeSocketErrorLogger,
) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('serving');
  });
  attachGuard(server, logger);
  const upgradedSockets = new Set<Socket>();
  const upgraded = new Promise<Socket>((resolve) => {
    server.once('upgrade', (_request, socket) => {
      const netSocket = socket as Socket;
      upgradedSockets.add(netSocket);
      resolve(netSocket);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    upgraded,
    async close() {
      for (const socket of upgradedSockets) {
        socket.destroy();
      }
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function sendAbortedUpgradeRequest(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const client = createConnection({ host: '127.0.0.1', port }, () => {
      client.write(
        [
          `GET ${UPGRADE_PATH} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          `Upgrade: ${HEADER_MARKER}`,
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${HEADER_MARKER}-key`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'),
      );
      resolve(client);
    });
    client.on('error', reject);
  });
}

function requestPlainText(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, path: '/' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () =>
        resolve(`${res.statusCode} ${Buffer.concat(chunks).toString('utf8')}`),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

describe('attachUpgradeSocketErrorHandler', () => {
  it('is exported by the HTTP security module', () => {
    expect(upgradeSocketGuard).toBeInstanceOf(Function);
  });

  it('keeps the HTTP server running when an aborted upgrade socket errors', async () => {
    const attachGuard = requireUpgradeSocketGuard();
    const uncaughtBefore = process.listenerCount('uncaughtException');
    const { warnings, nextWarning, logger } = createRecordingLogger();
    const server = await openGuardedServer(attachGuard, logger);

    try {
      const client = await sendAbortedUpgradeRequest(server.port);
      const socket = await server.upgraded;
      const reset = Object.assign(new Error('read ECONNRESET'), {
        code: 'ECONNRESET',
      });
      socket.destroy(reset);

      await expect(nextWarning).resolves.toContain('ECONNRESET');
      expect(socket.destroyed).toBe(true);
      expect(await requestPlainText(server.port)).toBe('200 serving');
      expect(process.listenerCount('uncaughtException')).toBe(uncaughtBefore);
      expect(warnings).toHaveLength(1);

      client.destroy();
    } finally {
      await server.close();
    }
  });

  it('logs neither request headers nor a client address', async () => {
    const attachGuard = requireUpgradeSocketGuard();
    const { warnings, nextWarning, logger } = createRecordingLogger();
    const server = await openGuardedServer(attachGuard, logger);

    try {
      const client = await sendAbortedUpgradeRequest(server.port);
      const socket = await server.upgraded;
      socket.destroy(
        Object.assign(
          new Error(`write EPIPE 127.0.0.1:${server.port} ${UPGRADE_PATH}`),
          { code: `EPIPE 127.0.0.1:${server.port}` },
        ),
      );

      const message = await nextWarning;
      expect(message).not.toContain('127.0.0.1');
      expect(message).not.toContain(UPGRADE_PATH);
      expect(message).not.toContain(HEADER_MARKER);
      expect(warnings).toHaveLength(1);

      client.destroy();
    } finally {
      await server.close();
    }
  });

  it('leaves an upgrade socket untouched while no error occurs', async () => {
    const attachGuard = requireUpgradeSocketGuard();
    const { warnings, logger } = createRecordingLogger();
    const server = await openGuardedServer(attachGuard, logger);

    try {
      const client = await sendAbortedUpgradeRequest(server.port);
      const socket = await server.upgraded;

      expect(socket.destroyed).toBe(false);
      expect(socket.writableEnded).toBe(false);
      expect(socket.bytesWritten).toBe(0);
      expect(warnings).toEqual([]);

      client.destroy();
    } finally {
      await server.close();
    }
  });
});
