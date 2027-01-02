import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureHttpSecurity } from './http-security.js';

@Controller('health')
class HealthController {
  @Get()
  getHealth() {
    return { ok: true };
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

  it('never configures trust proxy as true anywhere in src', () => {
    const offenders = listSourceFiles(join(import.meta.dirname, '../..'))
      .filter((file) => !file.endsWith('.spec.ts'))
      .filter((file) =>
        /trust proxy['"]\s*(,\s*true|\))/.test(readFileSync(file, 'utf8')),
      );
    expect(offenders).toEqual([]);
  });
});

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(path);
    }
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}
