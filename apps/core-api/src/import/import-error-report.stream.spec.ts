import { describe, expect, it, vi } from 'vitest';
import { text } from 'node:stream/consumers';
import { createImportErrorReportStream } from './import-error-report.stream.js';

describe('createImportErrorReportStream without the uploaded file', () => {
  it('fills a repeated column that the mapping names by its position', async () => {
    const stream = await createImportErrorReportStream({
      jobStore: {
        findErrorRowsAfter: () =>
          Promise.resolve([
            {
              row_no: 1,
              external_id: 'A-1',
              normalized_json: { phone: '111' },
              errors_json: [{ code: 'IMPORT_APPLY_FAILED' }],
            },
          ]),
      } as never,
      storage: { openReadStream: vi.fn() },
      tenantId: 'tenant',
      job: {
        id: 'job',
        mapping_json: { phone: 'Telefon (Spalte 2)' },
        options_json: {
          worker: { csv_headers: ['ID', 'Telefon', 'Telefon'] },
        },
      } as never,
      locale: 'en',
    });

    const [header, row] = (await text(stream)).split('\n');
    expect(header).toContain('Telefon;Telefon');
    expect(row.split(';').slice(1, 4)).toEqual(['', '111', '']);
  });
});
