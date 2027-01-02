import { describe, expect, it } from 'vitest';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureHttpSecurity } from './http-security.js';
import {
  parseTrustedProxyCidrs,
  parseTrustedProxyHops,
  resolveTrustProxySetting,
} from './trusted-proxy.js';

@Controller('probe')
class ProbeController {
  @Get()
  get(@Req() req: { ip?: string }) {
    return { ip: req.ip };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

const HOSTING_EGRESS = '198.51.100.7';

async function ipFor(
  forwardedFor: string,
  options: { hops?: string; cidrs?: string },
): Promise<string> {
  const moduleRef = await Test.createTestingModule({
    imports: [ProbeModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  configureHttpSecurity(app, {
    nodeEnv: 'test',
    trustedProxyHops: options.hops,
    trustedProxyCidrs: options.cidrs,
  });
  await app.init();
  try {
    const response = await request(app.getHttpServer())
      .get('/probe')
      .set('X-Forwarded-For', forwardedFor);
    return (response.body as { ip: string }).ip;
  } finally {
    await app.close();
  }
}

describe('trusted proxy hop layouts', () => {
  const cidrs = `${HOSTING_EGRESS}/32`;

  it('direct URL: forged entries never win, the real client is req.ip', async () => {
    // Socket peer = Google front end; it appended the real client 9.9.9.9.
    expect(await ipFor('1.2.3.4, 9.9.9.9', { cidrs })).toBe('9.9.9.9');
  });

  it('Hosting rewrite: the client behind the trusted Hosting egress is req.ip', async () => {
    // client forged 1.2.3.4, Hosting appended client 9.9.9.9, GFE appended Hosting.
    expect(await ipFor(`1.2.3.4, 9.9.9.9, ${HOSTING_EGRESS}`, { cidrs })).toBe(
      '9.9.9.9',
    );
  });

  it('direct URL: a forged Hosting-egress entry cannot expose a forged IP', async () => {
    // Real client 9.9.9.9 forges "1.2.3.4, <egress>" in front of itself.
    expect(await ipFor(`1.2.3.4, ${HOSTING_EGRESS}, 9.9.9.9`, { cidrs })).toBe(
      '9.9.9.9',
    );
  });

  it('without ranges, Hosting traffic resolves to the Hosting egress (safe, not forgeable)', async () => {
    expect(await ipFor(`1.2.3.4, 9.9.9.9, ${HOSTING_EGRESS}`, {})).toBe(
      HOSTING_EGRESS,
    );
  });
});

describe('trusted proxy once Hosting ranges are configured (AUT-2750 scenario 2)', () => {
  const configured = { hops: '1', cidrs: `${HOSTING_EGRESS}/32` };

  it('two Hosting-routed clients with different IPs resolve to different req.ip values', async () => {
    const first = await ipFor(`9.9.9.9, ${HOSTING_EGRESS}`, configured);
    const second = await ipFor(`8.8.8.8, ${HOSTING_EGRESS}`, configured);
    expect([first, second]).toEqual(['9.9.9.9', '8.8.8.8']);
  });

  it('a forged entry on the direct URL never wins', async () => {
    expect(await ipFor('1.2.3.4, 9.9.9.9', configured)).toBe('9.9.9.9');
  });

  it('a plain hop count of 2 without ranges would let a client forge req.ip', async () => {
    expect(await ipFor('1.2.3.4, 9.9.9.9', { hops: '2' })).toBe('1.2.3.4');
  });
});

describe('trusted proxy parsing', () => {
  it('accepts several ranges separated by semicolons', () => {
    const list = parseTrustedProxyCidrs('198.51.100.0/24;203.0.113.0/24');
    expect(list.check('203.0.113.9', 'ipv4')).toBe(true);
  });

  it.each([
    [undefined, 1],
    ['  ', 1],
    ['0', 0],
    ['2', 2],
  ])('hops %o -> %o', (raw, expected) => {
    expect(parseTrustedProxyHops(raw)).toBe(expected);
  });

  it.each(['true', '-1', '1.5', 'abc', '11'])('rejects hops %s', (value) => {
    expect(() => parseTrustedProxyHops(value)).toThrow(/TRUSTED_PROXY_HOPS/);
  });

  it.each(['nope', '1.2.3.4/33', '1.2.3.4/x', '::1/129', '1.2.3.4/8/8'])(
    'rejects cidr %s',
    (value) => {
      expect(() => parseTrustedProxyCidrs(value)).toThrow(
        /TRUSTED_PROXY_CIDRS/,
      );
    },
  );

  it('returns a plain number without ranges and a function with ranges', () => {
    expect(resolveTrustProxySetting(undefined, '')).toBe(1);
    expect(typeof resolveTrustProxySetting('1', '10.0.0.0/8')).toBe('function');
  });
});
