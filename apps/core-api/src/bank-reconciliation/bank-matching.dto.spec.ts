import { describe, expect, it } from 'vitest';
import type { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../common/validation.pipe.js';
import {
  bankVersionOf,
  ConfirmBankTransactionDto,
  IgnoreBankTransactionDto,
  UndoBankTransactionDto,
} from './bank-matching.dto.js';

const pipe = createGlobalValidationPipe();
const INVOICE = '0b6b3f1e-5c2a-4f6e-9c3a-6a1d3f8f2b11';

type Metatype = new () => object;

async function accept(metatype: Metatype, body: unknown) {
  return (await pipe.transform(body, { type: 'body', metatype })) as {
    expectedVersion?: number;
    transactionVersion?: number;
  };
}

async function refusal(metatype: Metatype, body: unknown) {
  try {
    await pipe.transform(body, { type: 'body', metatype });
  } catch (error) {
    return (error as BadRequestException).getResponse() as {
      code: string;
      field_issues: { field: string; code: string }[];
    };
  }
  throw new Error('expected a refusal');
}

const ACTIONS: [string, Metatype, object][] = [
  ['confirm', ConfirmBankTransactionDto, { invoiceId: INVOICE }],
  ['undo', UndoBankTransactionDto, {}],
  ['ignore', IgnoreBankTransactionDto, { reason: 'Privat' }],
];

/** AUT-2598: one version field `expectedVersion` for every bank action, `transactionVersion` as alias. */
describe.each(ACTIONS)(
  'bank action %s version field (AUT-2598)',
  (_n, dto, rest) => {
    it('accepts expectedVersion', async () => {
      const body = await accept(dto, { ...rest, expectedVersion: 3 });
      expect(bankVersionOf(body)).toBe(3);
    });

    it('accepts the alias transactionVersion', async () => {
      const body = await accept(dto, { ...rest, transactionVersion: 4 });
      expect(bankVersionOf(body)).toBe(4);
    });

    it('accepts both names with the same value; expectedVersion wins', async () => {
      const body = await accept(dto, {
        ...rest,
        expectedVersion: 5,
        transactionVersion: 5,
      });
      expect(bankVersionOf(body)).toBe(5);
    });

    it('refuses different values with BANK_VERSION_MISMATCH', async () => {
      const answer = await refusal(dto, {
        ...rest,
        expectedVersion: 5,
        transactionVersion: 6,
      });
      expect(answer.code).toBe('BANK_VERSION_MISMATCH');
      expect(answer.field_issues).toEqual([
        { field: 'transactionVersion', code: 'BANK_VERSION_MISMATCH' },
      ]);
    });

    it('reports a missing version as one issue only', async () => {
      const answer = await refusal(dto, { ...rest });
      expect(answer.field_issues).toEqual([
        { field: 'expectedVersion', code: 'required' },
      ]);
    });

    it('reports a null alias without expectedVersion as required', async () => {
      const answer = await refusal(dto, {
        ...rest,
        transactionVersion: null,
      });
      expect(answer.field_issues).toEqual([
        { field: 'expectedVersion', code: 'required' },
      ]);
    });

    it('still validates expectedVersion next to a null alias', async () => {
      const answer = await refusal(dto, {
        ...rest,
        expectedVersion: 'x',
        transactionVersion: null,
      });
      expect(answer.field_issues).toEqual([
        { field: 'expectedVersion', code: 'invalid_number' },
      ]);
    });
  },
);
