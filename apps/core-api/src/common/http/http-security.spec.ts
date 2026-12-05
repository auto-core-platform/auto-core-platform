import { readFileSync } from 'node:fs';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  configureHttpSecurity,
  resolveTrustedProxyHops,
} from './http-security.js';

@Controller('health')
class HealthController {
  @Get()
  getHealth() {
    return { ok: true };
  }

  @Get('ip')
  getIp(@Req() req: { ip?: string }) {
    return { ip: req.ip };
  }
}

@Module({ controllers: [HealthController] })
class HealthModule {}

describe('configureHttpSecurity', () => {
  it('adds production Helmet headers with a safe API CSP', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule],
    }).compile();
    const app = moduleRef.createNestApplication();

    configureHttpSecurity(app, {
      frontendUrl: 'https://app.example.com',
      nodeEnv: 'production',
    });
    await app.init();

    try {
      const response = await request(app.getHttpServer()).get('/health');

      expect(response.status).toBe(200);
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['content-security-policy']).toContain(
        "default-src 'self'",
      );
      expect(
        (
          app.getHttpAdapter().getInstance() as {
            get(name: string): unknown;
          }
        ).get('trust proxy'),
      ).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('accepts comma-separated frontend origins for HTTP CORS', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule],
    }).compile();
    const app = moduleRef.createNestApplication();

    configureHttpSecurity(app, {
      frontendUrl: 'https://app.example.com,https://admin.example.com',
      nodeEnv: 'test',
    });
    await app.init();

    try {
      const response = await request(app.getHttpServer())
        .options('/health')
        .set('Origin', 'https://admin.example.com')
        .set('Access-Control-Request-Method', 'GET');

      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe(
        'https://admin.example.com',
      );
    } finally {
      await app.close();
    }
  });

  it('ignores a forged X-Forwarded-For entry and keeps the proxy-appended client IP', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    configureHttpSecurity(app, { nodeEnv: 'test' });
    await app.init();

    try {
      // One trusted hop: the proxy appends the real client (9.9.9.9); the
      // client forged 1.2.3.4 in front of it.
      const response = await request(app.getHttpServer())
        .get('/health/ip')
        .set('X-Forwarded-For', '1.2.3.4, 9.9.9.9');
      expect(response.body.ip).toBe('9.9.9.9');

      const direct = await request(app.getHttpServer())
        .get('/health/ip')
        .set('X-Forwarded-For', '1.2.3.4');
      expect(direct.body.ip).toBe('1.2.3.4');
    } finally {
      await app.close();
    }
  });

  it('never configures trust proxy as true', () => {
    const source = readFileSync(
      new URL('./http-security.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/trust proxy['"]\s*,\s*true/);
  });
});

describe('resolveTrustedProxyHops', () => {
  it('defaults to one hop (direct Cloud Run URL)', () => {
    expect(resolveTrustedProxyHops(undefined)).toBe(1);
    expect(resolveTrustedProxyHops('  ')).toBe(1);
  });

  it('accepts explicit hop counts', () => {
    expect(resolveTrustedProxyHops('0')).toBe(0);
    expect(resolveTrustedProxyHops('2')).toBe(2);
  });

  it.each(['true', '-1', '1.5', 'abc', '11'])('rejects %s', (value) => {
    expect(() => resolveTrustedProxyHops(value)).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});
