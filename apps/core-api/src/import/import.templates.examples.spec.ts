import { describe, expect, it } from 'vitest';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import { normalizeCustomerRow } from './customer-import.logic.js';
import { parseCsvFile, rowToRecord } from './csv-parse.util.js';
import { getImportTemplate } from './import-entity-type.registry.js';
import { buildTemplateCsv } from './import.templates.js';
import { planOpenItemRows } from './legacy-open-item-import.logic.js';
import { normalizeLaborOperationRow } from './labor-operation-import.logic.js';
import {
  planPartMonthlyQuantityRow,
  planPartSiteHistoryRow,
} from './part-history-import.logic.js';
import { normalizePartRow } from './part-import.logic.js';
import { planPartSiteSettingRow } from './part-site-setting-import.logic.js';
import { normalizeSupplierPriceListRow } from './supplier-price-list-import.logic.js';
import { planTyreSetRows } from './tyre-set-import.logic.js';
import { normalizeVehicleRow } from './vehicle-import-normalize.row.js';
import { normalizeVendorRow } from './vendor-import.logic.js';

/** The example line of each wizard template, read back under the field keys. */
function example(entityType: ImportEntityType) {
  const template = getImportTemplate(entityType);
  const { headers, rows } = parseCsvFile(
    Buffer.from(buildTemplateCsv(template), 'utf8'),
  );
  expect(rows).toHaveLength(1);
  const mapping = Object.fromEntries(
    template.fields.map((field, index) => [field.key, headers[index]]),
  );
  return { record: rowToRecord(headers, rows[0]), mapping };
}

describe('import templates (AUT-3481)', () => {
  it('has a German header and an example line that the customer import accepts', () => {
    const { record, mapping } = example(ImportEntityType.CUSTOMER);
    const result = normalizeCustomerRow(record, mapping, {});
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({ address_country: 'AT' });
  });

  it('gives a vehicle example the import accepts, with a dotted mileage', () => {
    const { record, mapping } = example(ImportEntityType.VEHICLE);
    const result = normalizeVehicleRow(record, mapping, {});
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({ mileage: 45000 });
  });

  it('gives a price list example the import accepts', () => {
    const { record, mapping } = example(ImportEntityType.SUPPLIER_PRICE_LIST);
    const result = normalizeSupplierPriceListRow(record, mapping);
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({ cost_price: 12.5, unit: 'pcs' });
  });

  it('gives a labor operation example the import accepts', () => {
    const { record, mapping } = example(ImportEntityType.LABOR_OPERATION);
    const result = normalizeLaborOperationRow(record, mapping, {
      mappingByExternalId: new Map(),
      operationByCode: new Map(),
      operationById: new Map(),
      categoryByName: new Map(),
      externalIdSeenInFile: new Map(),
      codeSeenInFile: new Map(),
      awMinutesFor: () => 6,
    });
    expect(result.issues).toEqual([]);
  });

  it('gives a vendor example the import accepts, with brands split at commas', () => {
    const { record, mapping } = example(ImportEntityType.VENDOR);
    const brandByName = new Map([
      ['vw', { id: 1, name: 'VW' }],
      ['audi', { id: 2, name: 'Audi' }],
    ]);
    const result = normalizeVendorRow(record, mapping, { brandByName });
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({
      address_country: 'AT',
      brand_ids: [1, 2],
    });
  });

  it('gives a part example the import accepts', () => {
    const { record, mapping } = example(ImportEntityType.PART);
    const result = normalizePartRow(record, mapping, 'test', {
      brandByName: new Map(),
      revenueGroupByCode: new Map(),
      vendorIdByExternalId: new Map(),
    });
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({
      unit: 'pcs',
      cost_price: 6.5,
      retail_price: 12.9,
    });
  });

  it('gives two stock limit examples: new values and the word that removes them', () => {
    const template = getImportTemplate(ImportEntityType.PART_SITE_SETTING);
    const { headers, rows } = parseCsvFile(
      Buffer.from(buildTemplateCsv(template), 'utf8'),
    );
    expect(headers).toEqual(template.fields.map((field) => field.label_de));
    const ctx = {
      partBySku: new Map([
        ['MU-100', { id: 'part-1', unit: 'pcs', deactivated_at: null }],
        ['MU-101', { id: 'part-2', unit: 'pcs', deactivated_at: null }],
      ]),
      siteIdByCode: new Map([['MAIN', 'site-1']]),
      levelByKey: new Map([['part-2|site-1', { min_stock: 2, refill_to: 6 }]]),
      seenInFile: new Map<string, number>(),
    };
    const mapping = Object.fromEntries(
      template.fields.map((field) => [field.key, field.label_de]),
    );
    const planned = rows.map((row, index) =>
      planPartSiteSettingRow(
        index + 2,
        rowToRecord(headers, row),
        mapping,
        ctx,
      ),
    );
    expect(planned.map((row) => row.errors)).toEqual([[], []]);
    expect(planned.map((row) => row.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.UPDATE,
    ]);
    expect(planned.map((row) => row.normalized)).toMatchObject([
      { min_stock: 4, refill_to: 10 },
      { min_stock: null, refill_to: null },
    ]);
  });

  it('gives a part history example with German days (AUT-4904)', () => {
    const { record, mapping } = example(ImportEntityType.PART_SITE_HISTORY);
    const planned = planPartSiteHistoryRow(2, record, mapping, {
      partBySku: new Map([
        ['MU-100', { id: 'part-1', unit: 'pcs', deactivated_at: null }],
      ]),
      siteIdByCode: new Map([['MAIN', 'site-1']]),
      cutoverDayBySite: new Map([['site-1', '2026-12-31']]),
      seenInFile: new Map(),
      datesByKey: new Map(),
    });
    expect(planned.errors).toEqual([]);
    expect(planned.normalized).toMatchObject({
      last_issue_date: '2021-03-14',
      last_receipt_date: '2020-11-02',
      first_receipt_date: '2018-06-05',
    });
  });

  it('gives two month examples: a quantity and the word that removes it (AUT-4904)', () => {
    const template = getImportTemplate(
      ImportEntityType.PART_SITE_MONTHLY_QUANTITY,
    );
    const { headers, rows } = parseCsvFile(
      Buffer.from(buildTemplateCsv(template), 'utf8'),
    );
    expect(headers).toEqual(template.fields.map((field) => field.label_de));
    const mapping = Object.fromEntries(
      template.fields.map((field) => [field.key, field.label_de]),
    );
    const ctx = {
      partBySku: new Map([
        ['MU-100', { id: 'part-1', unit: 'pcs', deactivated_at: null }],
        ['MU-101', { id: 'part-2', unit: 'pcs', deactivated_at: null }],
      ]),
      siteIdByCode: new Map([['MAIN', 'site-1']]),
      cutoverDayBySite: new Map([['site-1', '2026-12-31']]),
      seenInFile: new Map<string, number>(),
      quantityByKey: new Map([['part-2|site-1|2026-11', 5]]),
    };
    const planned = rows.map((row, index) =>
      planPartMonthlyQuantityRow(
        index + 2,
        rowToRecord(headers, row),
        mapping,
        ctx,
      ),
    );
    expect(planned.map((row) => row.errors)).toEqual([[], []]);
    expect(planned.map((row) => row.normalized)).toMatchObject([
      { month: '2026-11', quantity: 12 },
      { month: '2026-11', quantity: null, existing_quantity: 5 },
    ]);
  });

  it('gives two open item examples with German amounts, days and types', () => {
    const template = getImportTemplate(ImportEntityType.LEGACY_OPEN_ITEM);
    const { headers, rows } = parseCsvFile(
      Buffer.from(buildTemplateCsv(template), 'utf8'),
    );
    expect(headers).toEqual(template.fields.map((field) => field.label_de));
    const planned = planOpenItemRows(
      rows.map((row, index) => ({
        rowNo: index + 2,
        record: rowToRecord(headers, row),
      })),
      Object.fromEntries(
        template.fields.map((field) => [field.key, field.label_de]),
      ),
      {
        customerIdByExternalId: new Map([['K-1001', 'customer-1']]),
        legalEntities: [{ id: 'entity-1', name: 'Muster GmbH' }],
        today: '2026-12-31',
      },
    );
    expect(planned.map((row) => row.errors)).toEqual([[], []]);
    expect(planned.map((row) => row.normalized)).toMatchObject([
      { item_type: 'INVOICE', original_amount: '1234.56' },
      { item_type: 'REMINDER_FEE', remaining_amount: '12.50' },
    ]);
  });

  it('gives a tyre set example with German words, days and wheel columns', () => {
    const { record, mapping } = example(ImportEntityType.TYRE_SET);
    const [planned] = planTyreSetRows([{ rowNo: 2, record }], mapping, {
      customerIdByExternalId: new Map([['K-1001', 'customer-1']]),
      vehicleByExternalId: new Map([
        ['F-2001', { id: 'vehicle-1', customer_id: 'customer-1' }],
      ]),
      siteByCode: new Map([['MAIN', { id: 'site-1', code: 'MAIN' }]]),
      locationsBySiteId: new Map(),
      tyreSetIdByExternalId: new Map(),
      options: {},
      today: '2026-12-31',
    });
    expect(planned.errors).toEqual([]);
    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.normalized).toMatchObject({
      season: 'WINTER',
      rim_type: 'ALLOY',
      status: 'IN_STORAGE',
      stored_since: '2026-04-10',
      planned_swap_on: '2026-10-15',
      dot_codes: ['1024'],
      tread_depth_mm_json: { FL: 6.5, FR: 6.5, RL: 6, RR: 6 },
    });
  });
});
