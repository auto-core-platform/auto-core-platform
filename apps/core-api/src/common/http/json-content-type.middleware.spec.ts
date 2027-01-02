import { beforeEach, describe, expect, it } from 'vitest';
import { Body, Controller, Get, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { GlobalExceptionFilter } from '../filters/global-exception.filter.js';
import { configureJsonContentTypeGuard } from './json-content-type.middleware.js';

const created: unknown[] = [];

@Controller()
class EchoController {
  @Post('customers')
  create(@Body() body: { first_name?: string }) {
    created.push(body);
    return { ok: true, first_name: body?.first_name ?? null };
  }

  @Post('empty-action')
  action() {
    return { ok: true };
  }

  @Post('mcp')
  mcp(@Body() body: unknown) {
    return { transport: 'own', body: body ?? null };
  }

  @Get('ping')
  ping() {
    return { ok: true };
  }
}

describe('configureJsonContentTypeGuard (AUT-2621)', () => {
  async function createApp() {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter());
    configureJsonContentTypeGuard(app);
    await app.init();
    return app;
  }

  beforeEach(() => {
    created.length = 0;
  });

  it('answers 415 with its own code for text/plain', async () => {
    const app = await createApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/api/customers')
        .set('Content-Type', 'text/plain')
        .send('{"first_name":"Anna"}')
        .expect(415);
      expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(created).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('answers 415 for form-urlencoded and creates no record', async () => {
    const app = await createApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/api/customers')
        .type('form')
        .send({ first_name: 'Anna' })
        .expect(415);
      expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(created).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it.each(['PATCH', 'PUT'] as const)('guards %s too', async (method) => {
    const app = await createApp();
    try {
      const agent = request(app.getHttpServer());
      const call = method === 'PATCH' ? agent.patch : agent.put;
      await call
        .call(agent, '/api/customers')
        .set('Content-Type', 'text/plain')
        .send('x')
        .expect(415);
    } finally {
      await app.close();
    }
  });

  it('leaves /api/mcp to the MCP transport, which answers non-JSON with its own envelope', async () => {
    const app = await createApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/api/mcp')
        .set('Content-Type', 'text/plain')
        .send('hello')
        .expect(201);
      expect(res.body.transport).toBe('own');
    } finally {
      await app.close();
    }
  });

  it('keeps valid JSON, multipart, bodyless POST and GET unchanged', async () => {
    const app = await createApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/api/customers')
        .send({ first_name: 'Anna' })
        .expect(201);
      expect(res.body.first_name).toBe('Anna');
      await request(app.getHttpServer())
        .post('/api/customers')
        .field('first_name', 'Cy')
        .expect(201);
      await request(app.getHttpServer()).post('/api/empty-action').expect(201);
      await request(app.getHttpServer()).get('/api/ping').expect(200);
    } finally {
      await app.close();
    }
  });
});
