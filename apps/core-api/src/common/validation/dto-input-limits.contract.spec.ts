import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  IsInt,
  IsNotEmpty,
  MinLength,
  ValidateNested,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  validate,
} from 'class-validator';
import { plainToInstance, Type } from 'class-transformer';
import { TrimmedNonEmptyString } from '../decorators/trimmed-non-empty-string.decorator.js';
import { Prisma } from '@prisma/client';
import {
  scanDtoInputLimitViolations,
  declaredMax,
  scanLoadedModule,
} from './dto-input-limits.scan.spec.support.js';
import { CreateBayDto } from '../../bay/dto/bay.dto.js';
import { UpdateCatalogProviderSettingsDto } from '../../settings/dto/catalog-provider-settings.dto.js';
import { UpdateLegalEntityDto } from '../../site/dto/site.dto.js';

const BASELINE: string[] = JSON.parse(
  readFileSync(
    new URL('./dto-input-limits.baseline.json', import.meta.url),
    'utf8',
  ),
) as string[];

const BASELINE_SIZE_CAP = 423;

describe('DTO input limits (baseline ratchet)', () => {
  let violations: string[];
  beforeAll(async () => {
    violations = await scanDtoInputLimitViolations();
  }, 120_000);

  it('has no new violations: every number needs @Max, every string a length/format bound, name/code/title non-empty', () => {
    const known = new Set(BASELINE);
    const added = violations.filter((entry) => !known.has(entry));
    expect(added).toEqual([]);
  });

  it('has no stale baseline entries: fixed fields must be removed from the baseline (it only shrinks)', () => {
    const current = new Set(violations);
    const stale = BASELINE.filter((entry) => !current.has(entry));
    expect(stale).toEqual([]);
  });

  it('never grows beyond the recorded size (AUT-2601 recorded size; lower this cap whenever entries are removed)', () => {
    expect(BASELINE.length).toBeLessThanOrEqual(BASELINE_SIZE_CAP);
  });

  it('keeps the baseline sorted and free of duplicates', () => {
    expect(BASELINE).toEqual([...new Set(BASELINE)].sort());
  });
});

describe('DTO input limits (scanner)', () => {
  const scan = (declare: () => object) =>
    scanLoadedModule('x.dto.ts', async () => declare());

  it('flags a string field without MaxLength', async () => {
    expect(
      await scan(() => {
        class StringWithoutLimit {
          @IsString() note!: string;
        }
        return { StringWithoutLimit };
      }),
    ).toEqual(['x.dto.ts#StringWithoutLimit.note:string-max-length']);
  });

  it('flags a number field without Max (IsInt and IsNumber)', async () => {
    const result = await scan(() => {
      class NumberWithoutMax {
        @IsInt() count!: number;
        @IsNumber() amount!: number;
      }
      return { NumberWithoutMax };
    });
    expect(result.sort()).toEqual([
      'x.dto.ts#NumberWithoutMax.amount:number-max',
      'x.dto.ts#NumberWithoutMax.count:number-max',
    ]);
  });

  it('flags a name field that may be empty, or that only passes IsNotEmpty/MinLength without trimming', async () => {
    const result = await scan(() => {
      class NameMayBeEmpty {
        @IsString() @MaxLength(10) name!: string;
      }
      class NameAcceptsSpaces {
        @IsString() @IsNotEmpty() @MaxLength(10) code!: string;
        @IsString() @MinLength(1) @MaxLength(10) title!: string;
      }
      return { NameMayBeEmpty, NameAcceptsSpaces };
    });
    expect(result.sort()).toEqual([
      'x.dto.ts#NameAcceptsSpaces.code:name-not-empty',
      'x.dto.ts#NameAcceptsSpaces.title:name-not-empty',
      'x.dto.ts#NameMayBeEmpty.name:name-not-empty',
    ]);
  });

  it('accepts bounded fields and trimmed non-empty names', async () => {
    expect(
      await scan(() => {
        class Bounded {
          @IsOptional() @IsInt() @Max(5) count?: number;
          @IsString() @MaxLength(10) note!: string;
          @TrimmedNonEmptyString(20) name!: string;
        }
        return { Bounded };
      }),
    ).toEqual([]);
  });

  it('scans nested classes that are not exported', async () => {
    const result = await scan(() => {
      class Inner {
        @IsString() firstName!: string;
        @IsInt() @Max(9) level!: number;
      }
      class Outer {
        @ValidateNested() @Type(() => Inner) inner!: Inner;
      }
      return { Outer };
    });
    expect(result).toEqual(['x.dto.ts#Inner.firstName:string-max-length']);
  });
});

describe('DTO limits fit the database column', () => {
  const INT32_MAX = 2147483647;
  const schema = readFileSync(
    new URL('../../../prisma/schema.prisma', import.meta.url),
    'utf8',
  );

  /** Largest value the column holds: Int → 2147483647, Decimal(p,s) → 10^(p-s) - 10^-s. */
  function columnLimit(model: string, column: string): number {
    const dmmfField = Prisma.dmmf.datamodel.models
      .find((entry) => entry.name === model)!
      .fields.find((entry) => entry.name === column)!;
    if (dmmfField.type === 'Int') return INT32_MAX;
    // The runtime dmmf has no native type, so the precision comes from the schema source.
    const block = schema
      .split(new RegExp(`^model ${model} \\{`, 'm'))[1]
      .split('\n}')[0];
    const match = new RegExp(
      `^\\s*${column}\\s+Decimal\\??\\s.*@db\\.Decimal\\((\\d+), (\\d+)\\)`,
      'm',
    ).exec(block);
    const [precision, scale] = [Number(match?.[1]), Number(match?.[2])];
    return 10 ** (precision - scale) - 10 ** -scale;
  }

  it.each([
    ['CreateBayDto', 'sortOrder', 'Bay', 'sort_order'],
    [
      'UpdateCatalogProviderSettingsDto',
      'awMinutes',
      'CatalogProviderSettings',
      'aw_minutes',
    ],
    [
      'UpdateCatalogProviderOemConcernDto',
      'awMinutes',
      'CatalogOemConcern',
      'aw_minutes',
    ],
    [
      'UpdateLegalEntityDto',
      'shopSuppliesCapNet',
      'LegalEntity',
      'shop_supplies_cap_net',
    ],
  ])('%s.%s cap fits %s.%s', (dto, property, model, column) => {
    expect(declaredMax(dto, property)).toBeLessThanOrEqual(
      columnLimit(model, column),
    );
  });

  it('computes the column limits it compares against', () => {
    expect(columnLimit('LegalEntity', 'shop_supplies_cap_net')).toBeCloseTo(
      99999999.99,
      2,
    );
    expect(columnLimit('Bay', 'sort_order')).toBe(INT32_MAX);
  });
});

describe('first consumers reject out-of-range input with VALUE_OUT_OF_RANGE', () => {
  async function failing(
    cls: new () => object,
    plain: Record<string, unknown>,
  ): Promise<{ property: string; code?: string }[]> {
    const errors = await validate(plainToInstance(cls, plain));
    return errors.flatMap((error) =>
      Object.keys(error.constraints ?? {}).map((type) => ({
        property: error.property,
        code: (error.contexts?.[type] as { code?: string } | undefined)?.code,
      })),
    );
  }

  it.each([99999999999, 10000])(
    'rejects bay sortOrder %s',
    async (sortOrder) => {
      expect(await failing(CreateBayDto, { name: 'A', sortOrder })).toEqual([
        { property: 'sortOrder', code: 'VALUE_OUT_OF_RANGE' },
      ]);
    },
  );

  it('accepts bay sortOrder 9999', async () => {
    expect(await failing(CreateBayDto, { name: 'A', sortOrder: 9999 })).toEqual(
      [],
    );
  });

  it.each([
    [121, 1],
    [0, 1],
    [99999999999, 1],
    [120, 0],
    [1, 0],
  ])('awMinutes %s is rejected: %s', async (awMinutes, rejected) => {
    const result = await failing(UpdateCatalogProviderSettingsDto, {
      awMinutes,
    });
    expect(result).toHaveLength(rejected ? 1 : 0);
  });

  it.each([1e15, 100000.01])('rejects shopSuppliesCapNet %s', async (value) => {
    expect(
      await failing(UpdateLegalEntityDto, { shopSuppliesCapNet: value }),
    ).toEqual([{ property: 'shopSuppliesCapNet', code: 'VALUE_OUT_OF_RANGE' }]);
  });

  it('accepts shopSuppliesCapNet 100000', async () => {
    expect(
      await failing(UpdateLegalEntityDto, { shopSuppliesCapNet: 100000 }),
    ).toEqual([]);
  });
});
