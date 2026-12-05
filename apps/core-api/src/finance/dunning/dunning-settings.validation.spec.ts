import { UnprocessableEntityException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/index.js';
import { DEFAULT_DUNNING_LEVELS } from './dunning.constants.js';
import {
  DunningLevelInputDto,
  UpdateDunningSettingsDto,
} from './dto/dunning-settings.dto.js';
import { validateDunningLevels } from './dunning-settings.validation.js';

function level(
  n: number,
  overrides: Partial<DunningLevelInputDto> = {},
): DunningLevelInputDto {
  return {
    level: n,
    days_after_due: 7 + n * 14,
    payment_deadline_days: 7,
    min_amount: 0,
    text_de: 'de',
    text_en: 'en',
    ...overrides,
  };
}

const valid = () => [level(0), level(1), level(2), level(3)];

function codeOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    return (error as UnprocessableEntityException).getResponse();
  }
  throw new Error('expected a 422');
}

describe('validateDunningLevels', () => {
  it('accepts level 0 plus three reminders and sorts by level', () => {
    const sorted = validateDunningLevels(valid().reverse());
    expect(sorted.map((entry) => entry.level)).toEqual([0, 1, 2, 3]);
  });

  it('rejects days that are not strictly ascending with 422', () => {
    const levels = valid();
    levels[2] = level(2, { days_after_due: levels[1].days_after_due });
    expect(codeOf(() => validateDunningLevels(levels))).toMatchObject({
      code: 'DUNNING_LEVEL_DAYS_NOT_ASCENDING',
    });
  });

  it('rejects gaps, a single level and more than five reminders with 422', () => {
    expect(() => validateDunningLevels([level(0), level(2)])).toThrow(
      UnprocessableEntityException,
    );
    expect(() => validateDunningLevels([level(0)])).toThrow(
      UnprocessableEntityException,
    );
    expect(() =>
      validateDunningLevels([0, 1, 2, 3, 4, 5, 6].map((n) => level(n))),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects a fee on level 0 with 422', () => {
    expect(
      codeOf(() =>
        validateDunningLevels([level(0, { fee_amount_company: 5 }), level(1)]),
      ),
    ).toMatchObject({ code: 'DUNNING_LEVEL_ZERO_FEE' });
    expect(() =>
      validateDunningLevels([level(0, { fee_amount_private: 5 }), level(1)]),
    ).toThrow(UnprocessableEntityException);
  });

  it('accepts a zero fee on level 0', () => {
    expect(() =>
      validateDunningLevels([
        level(0, { fee_amount_private: 0, fee_amount_company: 0 }),
        level(1),
      ]),
    ).not.toThrow();
  });

  it('rejects a PRIVATE fee > 0 without consumer_fee_agb_confirmed with 422', () => {
    const levels = [level(0), level(1, { fee_amount_private: 5 })];
    expect(codeOf(() => validateDunningLevels(levels))).toMatchObject({
      code: 'DUNNING_CONSUMER_FEE_UNCONFIRMED',
    });
  });

  it('accepts a PRIVATE fee > 0 with the confirmation', () => {
    expect(() =>
      validateDunningLevels([
        level(0),
        level(1, { fee_amount_private: 5, consumer_fee_agb_confirmed: true }),
      ]),
    ).not.toThrow();
  });
});

describe('dunning defaults (anti-criteria)', () => {
  it('keeps every default level fee-free: no fee ladder', () => {
    const keys = DEFAULT_DUNNING_LEVELS.flatMap((entry) =>
      Object.keys(entry).filter((key) => key.includes('fee')),
    );
    expect(keys).toEqual([]);
    expect(DEFAULT_DUNNING_LEVELS).toHaveLength(4);
  });
});

describe('dunning settings DTO', () => {
  const pipe = createGlobalValidationPipe();
  const metadata = {
    type: 'body' as const,
    metatype: UpdateDunningSettingsDto,
  };

  it('rejects interest fields (no interest configuration in the MVP)', async () => {
    const body = {
      levels: [{ ...level(0), interest_rate: 9.2 }, level(1)],
    };
    await expect(pipe.transform(body, metadata)).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      pipe.transform(
        { ...body, levels: valid(), default_interest: 4 },
        metadata,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a per-level B2B flat fee (only the single tenant setting exists)', async () => {
    for (const extra of [
      { b2b_flat_fee_enabled: true },
      { b2b_flat_fee_amount: 40 },
    ]) {
      const body = { levels: [level(0), { ...level(1), ...extra }] };
      await expect(pipe.transform(body, metadata)).rejects.toMatchObject({
        status: 400,
      });
    }
    await expect(
      pipe.transform(
        { b2b_flat_fee_enabled: false, levels: valid() },
        metadata,
      ),
    ).resolves.toBeInstanceOf(UpdateDunningSettingsDto);
  });
});
