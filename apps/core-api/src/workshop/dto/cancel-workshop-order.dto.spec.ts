import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { CancelWorkshopOrderDto } from './cancel-workshop-order.dto.js';

const RESERVATION_ID = '550e8400-e29b-41d4-a716-446655440000';
const BIN_ID = '550e8400-e29b-41d4-a716-446655440001';

/** Every failed rule as "property.rule", nested entries included. */
const failedRules = (errors: ValidationError[]): string[] =>
  errors.flatMap((error) => [
    ...Object.keys(error.constraints ?? {}).map(
      (rule) => `${error.property}.${rule}`,
    ),
    ...failedRules(error.children ?? []),
  ]);

const validateReturns = async (choices: object[]): Promise<string[]> =>
  failedRules(
    await validate(
      plainToInstance(CancelWorkshopOrderDto, {
        reason: 'DUPLICATE',
        issuedReturns: choices.map((choice) => ({
          reservationId: RESERVATION_ID,
          quantity: 2,
          ...choice,
        })),
      }),
    ),
  );

describe('CancelWorkshopOrderDto issuedReturns (AUT-4826)', () => {
  it.each<[string, object[], string[]]>([
    ['a bin', [{ locationId: BIN_ID }], []],
    ['a part that stays issued', [{ staysIssued: true }], []],
    ['neither choice', [{}], ['locationId.isUuid']],
    [
      'staysIssued false',
      [{ locationId: BIN_ID, staysIssued: false }],
      ['staysIssued.equals'],
    ],
    [
      'the same reservation twice',
      [{ locationId: BIN_ID }, { locationId: BIN_ID }],
      ['issuedReturns.arrayUnique'],
    ],
  ])('checks %s', async (_name, choices, expected) => {
    expect(await validateReturns(choices)).toEqual(expected);
  });
});
