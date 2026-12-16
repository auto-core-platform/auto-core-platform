import { readFileSync } from 'node:fs';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  validate,
} from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { Prisma } from '@prisma/client';
import {
  scanDtoInputLimitViolations,
  scanExportedClasses,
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

  it('keeps the baseline sorted and free of duplicates', () => {
    expect(BASELINE).toEqual([...new Set(BASELINE)].sort());
  });
});

describe('DTO input limits (scanner)', () => {
  it('flags a string field without MaxLength', () => {
    class StringWithoutLimit {
      @IsString() note!: string;
    }
    expect(scanExportedClasses('x.dto.ts', [StringWithoutLimit])).toEqual([
      'x.dto.ts#StringWithoutLimit.note:string-max-length',
    ]);
  });

  it('flags a number field without Max (IsInt and IsNumber)', () => {
    class NumberWithoutMax {
      @IsInt() count!: number;
      @IsNumber() amount!: number;
    }
    expect(scanExportedClasses('x.dto.ts', [NumberWithoutMax]).sort()).toEqual([
      'x.dto.ts#NumberWithoutMax.amount:number-max',
      'x.dto.ts#NumberWithoutMax.count:number-max',
    ]);
  });

  it('flags a name field that may be empty', () => {
    class NameMayBeEmpty {
      @IsString() @MaxLength(10) name!: string;
    }
    expect(scanExportedClasses('x.dto.ts', [NameMayBeEmpty])).toEqual([
      'x.dto.ts#NameMayBeEmpty.name:name-not-empty',
    ]);
  });

  it('accepts bounded fields', () => {
    class Bounded {
      @IsOptional() @IsInt() @Max(5) count?: number;
      @IsString() @MaxLength(10) note!: string;
    }
    expect(scanExportedClasses('x.dto.ts', [Bounded])).toEqual([]);
  });
});

describe('DTO limits fit the database column', () => {
  const field = (modelName: string, fieldName: string) =>
    Prisma.dmmf.datamodel.models
      .find((entry) => entry.name === modelName)!
      .fields.find((entry) => entry.name === fieldName)!;

  it('maps bay sortOrder and awMinutes to Int columns, whose caps are below 2147483647', () => {
    expect(field('Bay', 'sort_order').type).toBe('Int');
    expect(field('CatalogProviderSettings', 'aw_minutes').type).toBe('Int');
    expect(9999).toBeLessThanOrEqual(2147483647);
    expect(120).toBeLessThanOrEqual(2147483647);
  });

  it('keeps the shopSuppliesCapNet cap within Decimal(10,2)', () => {
    expect(field('LegalEntity', 'shop_supplies_cap_net').type).toBe('Decimal');
    // The runtime dmmf has no native type, so the precision comes from the schema source.
    const schema = readFileSync(
      new URL('../../../prisma/schema.prisma', import.meta.url),
      'utf8',
    );
    const match =
      /shop_supplies_cap_net\s+Decimal\?\s+@db\.Decimal\((\d+), (\d+)\)/.exec(
        schema,
      );
    const [precision, scale] = [Number(match?.[1]), Number(match?.[2])];
    expect(100_000).toBeLessThan(10 ** (precision - scale));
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
