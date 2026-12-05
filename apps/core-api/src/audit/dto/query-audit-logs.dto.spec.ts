import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryAuditLogsDto } from './query-audit-logs.dto.js';

const errorsFor = async (query: Record<string, string>) =>
  validate(plainToInstance(QueryAuditLogsDto, query));

describe('QueryAuditLogsDto date filters', () => {
  it.each(['2026-12-05', '2026-12-05T10:00:00.000Z'])(
    'accepts %s',
    async (value) => {
      expect(await errorsFor({ startDate: value, endDate: value })).toEqual(
        [],
      );
    },
  );

  it.each(['2026-W01', '2026-340', '2026-02-30', 'garbage', '20261205'])(
    'rejects %s for startDate and endDate',
    async (value) => {
      const errors = await errorsFor({ startDate: value, endDate: value });
      expect(errors.map((e) => e.property).sort()).toEqual([
        'endDate',
        'startDate',
      ]);
    },
  );
});
