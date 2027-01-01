import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  Controller,
  Get,
  type INestApplication,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { enableGracefulShutdown } from './graceful-shutdown.js';

const LIMITS = { closeMs: 2_000, sentryFlushMs: 100, idleConnectionMs: 100 };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const events: string[] = [];
let arrived = deferred();
let gate = deferred();

@Controller()
class SlowController {
  @Get('slow')
  async slow(): Promise<string> {
    arrived.resolve();
    await gate.promise;
    events.push('request answered');
    return 'finished';
  }
}

@Module({ controllers: [SlowController] })
class SlowModule implements OnApplicationShutdown {
  onApplicationShutdown(): void {
    events.push('shutdown hooks');
  }
}

describe('enableGracefulShutdown', () => {
  const signals = ['SIGTERM', 'SIGINT'] as const;
  const ownListeners = signals.map((signal) => process.listeners(signal));
  let app: INestApplication;
  let client: Socket | undefined;

  afterEach(async () => {
    signals.forEach((signal, index) => {
      for (const listener of process.listeners(signal)) {
        if (!ownListeners[index].includes(listener)) {
          process.removeListener(signal, listener);
        }
      }
    });
    gate.resolve();
    client?.destroy();
    await app.close();
    jest.restoreAllMocks();
  });

  async function start(limits = LIMITS, close = () => app.close()) {
    events.length = 0;
    arrived = deferred();
    gate = deferred();
    const exit = deferred<number>();
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation(((code: number) => exit.resolve(code)) as never);

    app = await NestFactory.create(SlowModule, { logger: false });
    const getHttpServer = () => app.getHttpServer() as Server;
    enableGracefulShutdown(
      { getHttpServer, close } as INestApplication,
      limits,
    );
    await app.listen(0, '127.0.0.1');
    const server = getHttpServer();
    const { port } = server.address() as AddressInfo;
    return { server, port, exitCode: exit.promise, exitSpy };
  }

  it('answers the request in progress, takes no new one, then runs the hooks and exits with 0', async () => {
    const { server, port, exitCode, exitSpy } = await start();
    const url = `http://127.0.0.1:${port}/slow`;
    const running = fetch(url);
    await arrived.promise;

    process.emit('SIGTERM');
    process.emit('SIGTERM');
    while (server.listening) await new Promise(setImmediate);

    await expect(fetch(url)).rejects.toThrow();
    expect(exitSpy).not.toHaveBeenCalled();
    gate.resolve();
    expect(await (await running).text()).toBe('finished');
    expect(await exitCode).toBe(0);
    expect(events).toEqual(['request answered', 'shutdown hooks']);
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });

  it('closes a WebSocket whose client does not answer', async () => {
    const { server, port, exitCode } = await start();
    const upgraded = new Promise<void>((resolve) =>
      server.on('upgrade', () => resolve()),
    );
    client = connect(port, '127.0.0.1');
    client.on('error', () => undefined);
    client.write(
      'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    );
    await upgraded;

    process.emit('SIGTERM');

    expect(await exitCode).toBe(0);
  });

  it('exits with 1 when a request outlives the time limit', async () => {
    const { port, exitCode } = await start({ ...LIMITS, closeMs: 200 });
    const running = fetch(`http://127.0.0.1:${port}/slow`);
    await arrived.promise;

    process.emit('SIGTERM');

    expect(await exitCode).toBe(1);
    gate.resolve();
    await running;
  });

  it('exits with 1 when closing the app fails', async () => {
    const { exitCode } = await start(LIMITS, () =>
      Promise.reject(new Error('no')),
    );

    process.emit('SIGINT');

    expect(await exitCode).toBe(1);
  });
});
