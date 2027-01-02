import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Body,
  Controller,
  type INestApplication,
  Patch,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configurePurchaseInvoiceBodyParser } from './purchase-invoice-body-parser.js';

@Controller()
class EchoController {
  @Post('purchase-invoices')
  create(@Body() body: { blob: string }) {
    return { length: body.blob.length };
  }

  @Patch('purchase-invoices/:id')
  update(@Body() body: { blob: string }) {
    return { length: body.blob.length };
  }

  @Post('other')
  other(@Body() body: { blob: string }) {
    return { length: body.blob.length };
  }
}

describe('configurePurchaseInvoiceBodyParser (AUT-4880)', () => {
  const body = { blob: 'a'.repeat(300_000) };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    configurePurchaseInvoiceBodyParser(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a 300 KB bill on create and update', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/purchase-invoices')
      .set('Authorization', 'Bearer token')
      .send(body)
      .expect(201);
    expect(created.body.length).toBe(300_000);

    const updated = await request(app.getHttpServer())
      .patch('/api/purchase-invoices/bill-1')
      .set('Authorization', 'Bearer token')
      .send(body)
      .expect(200);
    expect(updated.body.length).toBe(300_000);
  });

  it('keeps the 100 KB limit for other routes and without Authorization', async () => {
    const other = await request(app.getHttpServer())
      .post('/api/other')
      .set('Authorization', 'Bearer token')
      .send(body);
    expect(other.status).toBe(413);

    const anonymous = await request(app.getHttpServer())
      .post('/api/purchase-invoices')
      .send(body);
    expect(anonymous.status).toBe(413);
  });
});
