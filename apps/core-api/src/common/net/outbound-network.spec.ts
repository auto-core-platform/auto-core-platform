import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:net';
import { defaultOutboundNetwork } from './outbound-network.js';

/** TLS record header announcing a 16383-byte record, then one byte every 40 ms: never finishes, never idles. */
function slowDripServer(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.write(Buffer.from([0x16, 0x03, 0x03, 0x3f, 0xff]));
      const drip = setInterval(() => socket.write(Buffer.from([0x00])), 40);
      socket.on('error', () => undefined);
      socket.on('close', () => clearInterval(drip));
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: typeof address === 'object' && address ? address.port : 0,
      });
    });
  });
}

describe('defaultOutboundNetwork deadline', () => {
  it('aborts a slowly trickling TLS handshake at the hard deadline, although bytes keep arriving', async () => {
    const { server, port } = await slowDripServer();
    const started = Date.now();
    try {
      await expect(
        defaultOutboundNetwork.post({
          address: '127.0.0.1',
          hostname: '127.0.0.1',
          port,
          path: '/',
          headers: {},
          body: '{}',
          signal: AbortSignal.timeout(400),
        }),
      ).rejects.toThrow('OUTBOUND_TIMEOUT');
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      server.close();
    }
  });

  it('rejects at once when the deadline has already passed, for resolve and post', async () => {
    const signal = AbortSignal.abort();
    await expect(
      defaultOutboundNetwork.resolve('example.com', signal),
    ).rejects.toThrow('OUTBOUND_TIMEOUT');
    await expect(
      defaultOutboundNetwork.post({
        address: '127.0.0.1',
        hostname: 'example.com',
        port: 9,
        path: '/',
        headers: {},
        body: '{}',
        signal,
      }),
    ).rejects.toThrow('OUTBOUND_TIMEOUT');
  });

  it('request() gives up at the connect deadline long before the hard deadline when the TLS handshake never ends', async () => {
    const { server, port } = await slowDripServer();
    const started = Date.now();
    try {
      await expect(
        defaultOutboundNetwork.request({
          method: 'GET',
          address: '127.0.0.1',
          hostname: '127.0.0.1',
          port,
          path: '/',
          headers: {},
          signal: AbortSignal.timeout(5000),
          connectTimeoutMs: 150,
          maxResponseBytes: 1024,
        }),
      ).rejects.toThrow('OUTBOUND_TIMEOUT');
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      server.close();
    }
  });

  it('request() rejects at once when the deadline has already passed', async () => {
    await expect(
      defaultOutboundNetwork.request({
        method: 'PUT',
        address: '127.0.0.1',
        hostname: 'example.com',
        port: 9,
        path: '/',
        headers: {},
        body: '{}',
        signal: AbortSignal.abort(),
        connectTimeoutMs: 1000,
        maxResponseBytes: 1024,
      }),
    ).rejects.toThrow('OUTBOUND_TIMEOUT');
  });
});
