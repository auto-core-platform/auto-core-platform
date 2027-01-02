import { describe, expect, it } from 'vitest';
import { Controller, Post, Body } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureLoanerProtocolBodyParser } from './loaner-protocol-body-parser.js';

@Controller()
class EchoController {
  @Post('workshop/loaner-bookings/:id/return')
  loanerReturn(@Body() body: { blob: string }) {
    return { length: body.blob.length };
  }

  @Post('other')
  other(@Body() body: { blob?: string; small?: string }) {
    return { small: body.small ?? null };
  }
}

describe('configureLoanerProtocolBodyParser', () => {
  async function createApp() {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    configureLoanerProtocolBodyParser(app);
    await app.init();
    return app;
  }

  it('accepts a 300 KB body on hand-over and return', async () => {
    const app = await createApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings/b-1/return')
        .set('Authorization', 'Bearer token')
        .send({ blob: 'a'.repeat(300_000) })
        .expect(201);
      expect(res.body.length).toBe(300_000);
    } finally {
      await app.close();
    }
  });

  it('keeps the default parser and its 100 KB limit for other routes', async () => {
    const app = await createApp();
    try {
      const ok = await request(app.getHttpServer())
        .post('/api/other')
        .send({ small: 'x' })
        .expect(201);
      expect(ok.body.small).toBe('x');
      await request(app.getHttpServer())
        .post('/api/other')
        .send({ blob: 'a'.repeat(300_000) })
        .expect(413);
    } finally {
      await app.close();
    }
  });

  it('applies the default 100 KB limit to a 2 MB hand-over without Authorization', async () => {
    const app = await createApp();
    try {
      await request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings/b-1/return')
        .send({ blob: 'a'.repeat(2_000_000) })
        .expect(413);
    } finally {
      await app.close();
    }
  });
});
