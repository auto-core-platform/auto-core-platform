import { describe, expect, it } from 'vitest';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RecordBadDebtDto } from './bad-debt.dto.js';

const complete = {
  requestId: '5b8f5a5e-6d1f-4b54-8f0b-0a8f1f1f1f1f',
  reason: 'INSOLVENCY',
  uncollectibleOn: '2026-12-10',
  amount: '120.00',
};

const invalid = async (body: Record<string, string>) =>
  (await validate(plainToInstance(RecordBadDebtDto, body))).map(
    ({ property }) => property,
  );

describe('RecordBadDebtDto (AUT-4237)', () => {
  it('accepts a complete request', async () => {
    await expect(invalid(complete)).resolves.toEqual([]);
  });

  it.each(['reason', 'uncollectibleOn'] as const)(
    'refuses a request without %s',
    async (field) => {
      const { [field]: _omitted, ...body } = complete;
      await expect(invalid(body)).resolves.toEqual([field]);
    },
  );
});
