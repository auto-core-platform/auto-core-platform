import { describe, expect, it, vi } from 'vitest';
import { CustomFieldType, ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  applyImportNumberFormat,
  resolveImportNumberFormat,
} from './import-number-format.js';
import type { ImportJobOptions } from './import.types.js';
import {
  extractCustomFieldMappings,
  loadValidatedImportCustomFieldDefs,
  mergeCustomFieldValuesForUpdate,
  pickIncomingCustomFields,
  parseAndValidateCustomFieldValues,
} from './import-custom-fields.util.js';
import type { CustomFieldDefinitionLike } from '../custom-fields/custom-fields.validation.js';

describe('import-custom-fields.util', () => {
  const defs: CustomFieldDefinitionLike[] = [
    {
      key: 'legacy_tier',
      type: CustomFieldType.TEXT,
      options: null,
      archived: false,
    },
    {
      key: 'discount_pct',
      type: CustomFieldType.NUMBER,
      options: null,
      archived: false,
    },
    {
      key: 'member_since',
      type: CustomFieldType.DATE,
      options: null,
      archived: false,
    },
    {
      key: 'vip',
      type: CustomFieldType.BOOLEAN,
      options: null,
      archived: false,
    },
    {
      key: 'segment',
      type: CustomFieldType.SELECT,
      options: ['A', 'B'],
      archived: false,
    },
  ];

  it('extracts only custom_fields.<key> entries with non-empty csvColumn', () => {
    expect(
      extractCustomFieldMappings({
        external_id: 'Kunden-Nr',
        'custom_fields.legacy_tier': 'Stufe',
        'custom_fields.empty': '  ',
        'custom_fields.': 'Ignored',
      }),
    ).toEqual([{ key: 'legacy_tier', csvColumn: 'Stufe' }]);
  });

  it('parses and validates TEXT, NUMBER (German), DATE (ISO & DE), BOOLEAN, and SELECT values', () => {
    const { values, issues } = parseAndValidateCustomFieldValues(
      {
        Stufe: 'Gold',
        Rabatt: '12,5',
        MitgliedSeit: '15.03.2020',
        VIP: 'ja',
        Segment: 'A',
      },
      [
        { key: 'legacy_tier', csvColumn: 'Stufe' },
        { key: 'discount_pct', csvColumn: 'Rabatt' },
        { key: 'member_since', csvColumn: 'MitgliedSeit' },
        { key: 'vip', csvColumn: 'VIP' },
        { key: 'segment', csvColumn: 'Segment' },
      ],
      new Map(defs.map((d) => [d.key, d])),
    );

    expect(issues).toEqual([]);
    expect(values).toEqual({
      legacy_tier: 'Gold',
      discount_pct: 12.5,
      member_since: '2020-03-15',
      vip: true,
      segment: 'A',
    });
  });

  it('reports per-field validation errors when values fail type checks and skips blank cells', () => {
    const { values, issues } = parseAndValidateCustomFieldValues(
      {
        Stufe: '',
        Rabatt: 'not-a-number',
        MitgliedSeit: '2026-02-30',
        VIP: 'maybe',
        Segment: 'Z',
      },
      [
        { key: 'legacy_tier', csvColumn: 'Stufe' },
        { key: 'discount_pct', csvColumn: 'Rabatt' },
        { key: 'member_since', csvColumn: 'MitgliedSeit' },
        { key: 'vip', csvColumn: 'VIP' },
        { key: 'segment', csvColumn: 'Segment' },
      ],
      new Map(defs.map((d) => [d.key, d])),
    );

    expect(values).toEqual({});
    expect(issues).toHaveLength(4);
    expect(issues.map((i) => i.field)).toEqual([
      'custom_fields.discount_pct',
      'custom_fields.member_since',
      'custom_fields.vip',
      'custom_fields.segment',
    ]);
    expect(issues.map((i) => i.code)).toEqual([
      'CUSTOM_FIELD_NUMBER_INVALID',
      'CUSTOM_FIELD_VALUE_INVALID',
      'CUSTOM_FIELD_VALUE_INVALID',
      'CUSTOM_FIELD_VALUE_INVALID',
    ]);
  });

  it('rejects a column mapped to a reserved key, even with an existing field', async () => {
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({ custom_fields_enabled: true }),
      },
      customFieldDefinition: {
        findMany: vi.fn().mockResolvedValue([
          {
            key: 'mail_stop',
            type: CustomFieldType.BOOLEAN,
            options: null,
            archived: false,
          },
        ]),
      },
    } as unknown as PrismaService;

    await expect(
      loadValidatedImportCustomFieldDefs(prisma, 'tenant-1', 'CUSTOMER', [
        { key: 'mail_stop', csvColumn: 'Werbung' },
      ]),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_KEY_RESERVED' },
    });
  });

  it('drops reserved keys from a planned import row', () => {
    expect(
      pickIncomingCustomFields({
        custom_fields: {
          mail_stop: false,
          privacy_objection_origin: 'x',
          vip: true,
        },
      }),
    ).toEqual({ vip: true });
    expect(
      pickIncomingCustomFields({ custom_fields: { mail_stop: true } }),
    ).toBeNull();
  });

  it('merges custom_fields on update while respecting fill_empty_only', () => {
    const existing = { legacy_tier: 'Silver', untouched: 'keep' };
    expect(
      mergeCustomFieldValuesForUpdate(
        existing,
        { legacy_tier: 'Gold', vip: true },
        false,
      ),
    ).toEqual({ legacy_tier: 'Gold', untouched: 'keep', vip: true });

    expect(
      mergeCustomFieldValuesForUpdate(
        existing,
        { legacy_tier: 'Gold', vip: true },
        true,
      ),
    ).toEqual({ legacy_tier: 'Silver', untouched: 'keep', vip: true });
  });
});

describe('custom number cells behind the import number question (AUT-3526)', () => {
  const header = 'custom_fields.laenge';
  const mapping = { [header]: header };
  const def: CustomFieldDefinitionLike = {
    key: 'laenge',
    type: CustomFieldType.NUMBER,
    options: null,
    archived: false,
  };
  const prisma = {
    customFieldDefinition: {
      findMany: () => Promise.resolve([{ key: 'laenge' }]),
    },
  } as unknown as PrismaService;

  async function read(cells: string[], options: ImportJobOptions = {}) {
    const rows = cells.map((cell) => [cell]);
    await resolveImportNumberFormat({
      prisma,
      tenantId: 't1',
      entityType: ImportEntityType.CUSTOMER,
      mapping,
      headers: [header],
      rows,
      options,
    });
    const parsed = applyImportNumberFormat(
      { headers: [header], rows, delimiter: ';', sha256: '' },
      mapping,
      options,
    );
    return parsed.rows.map(
      ([cell]) =>
        parseAndValidateCustomFieldValues(
          { [header]: cell },
          extractCustomFieldMappings(mapping),
          new Map([[def.key, def]]),
        ).values.laenge,
    );
  }

  it('reads "1.200", "1.200,50", "12,5" and "1 200" in a German file', async () => {
    await expect(read(['1.200', '1.200,50', '12,5', '1 200'])).resolves.toEqual(
      [1200, 1200.5, 12.5, 1200],
    );
  });

  it('reads "12.5" as 12.5', async () => {
    await expect(read(['12.5'])).resolves.toEqual([12.5]);
  });

  it('asks about a lone "1.200" and follows the answer', async () => {
    await expect(read(['1.200'])).rejects.toMatchObject({
      response: { code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT', value: '1.200' },
    });
    await expect(
      read(['1.200'], { ambiguous_number_reading: 'thousands' }),
    ).resolves.toEqual([1200]);
    await expect(
      read(['1.200'], { ambiguous_number_reading: 'decimal' }),
    ).resolves.toEqual([1.2]);
  });
});
