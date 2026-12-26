import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { serializeCsv } from '../../src/import/csv-parse.util.js';

/** Starts a supplier dry run that updates existing suppliers and returns its job id. */
export async function uploadVendorDryRun(
  app: INestApplication,
  authorization: string,
  mapping: Record<string, string>,
  headers: string[],
  rows: string[][],
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/api/imports')
    .set('Authorization', authorization)
    .field('entityType', 'VENDOR')
    .field('sourceSystem', 'legacy-dms')
    .field('mapping', JSON.stringify(mapping))
    .field('options', JSON.stringify({ update_existing: true }))
    .attach(
      'file',
      Buffer.from(serializeCsv(headers, rows, ';'), 'utf8'),
      'vendors.csv',
    )
    .expect(201);
  return (response.body as { id: string }).id;
}
