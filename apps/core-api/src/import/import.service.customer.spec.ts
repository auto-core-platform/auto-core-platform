import { beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_OMITTED_MARKER } from '../audit/audit-field-policy.js';
import {
  AuditLogAction,
  ImportEntityType,
  ImportJobStatus,
  ImportRowAction,
  Prisma,
} from '@prisma/client';
import { REVEAL_CUSTOMER_PHONES } from '../customer/customer-phones.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  ACTOR_DB_ID,
  JOB_ID,
  SOURCE_SYSTEM,
  TENANT_ID,
  arrangeApply,
  dryRunParams,
  importJobRecord,
  jobRowRecord,
  setupImportHarness,
} from './import.service.spec.support.js';

const HEADER = [
  'Kunden-Nr',
  'Typ',
  'Firmenname',
  'Vorname',
  'Nachname',
  'E-Mail',
  'Telefon',
  'UID',
  'Straße',
  'PLZ',
  'Ort',
  'Land',
].join(';');

const MAPPING = {
  external_id: 'Kunden-Nr',
  type: 'Typ',
  company_name: 'Firmenname',
  first_name: 'Vorname',
  last_name: 'Nachname',
  email: 'E-Mail',
  phone: 'Telefon',
  vat_id: 'UID',
  address_street: 'Straße',
  address_zip: 'PLZ',
  address_city: 'Ort',
  address_country: 'Land',
};

const csvOf = (...lines: string[][]) =>
  [HEADER, ...lines.map((cells) => cells.join(';'))].join('\n') + '\n';

const EMPTY_ROW = Array.from({ length: 12 }, () => '');

function withCells(overrides: Record<number, string>): string[] {
  return EMPTY_ROW.map((cell, index) => overrides[index] ?? cell);
}

// Column indexes in HEADER order, to keep fixture rows readable.
const COL = {
  externalId: 0,
  type: 1,
  companyName: 2,
  firstName: 3,
  lastName: 4,
  email: 5,
  phone: 6,
  vatId: 7,
  street: 8,
  zip: 9,
  city: 10,
  country: 11,
};

function existingCustomer(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cust-1',
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Anna',
    last_name: 'Berger',
    email: null,
    phone: null,
    vat_id: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
    phone_kind: null,
    phone_note: null,
    further_phones: [],
    further_phone_digits: null,
    ...overrides,
  };
}
// An overwriting customer import that changes the address withdraws the advisor's confirmation (ADR-0025 §8).

describe('ImportService customer import (characterization)', () => {
  const h = setupImportHarness();

  function dryRunRows(text: string, optionsJson = {}) {
    return h.service
      .createDryRunFromUpload(
        dryRunParams(ImportEntityType.CUSTOMER, text, {
          mappingJson: MAPPING,
          optionsJson,
        }),
      )
      .then(
        () => h.prisma.importJob.create.mock.calls.at(-1)![0].data.rows.create,
      );
  }

  describe('dry run', () => {
    it('plans new customers and normalizes type, names, email and country', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.type]: 'Firma',
          [COL.companyName]: 'Autohaus Muster',
          [COL.email]: 'Info@Muster.AT',
          [COL.phone]: '+43 1',
          [COL.street]: 'Hauptstr. 1',
          [COL.zip]: '1010',
          [COL.city]: 'Wien',
          [COL.country]: 'AT',
        }),
        withCells({
          [COL.externalId]: 'K-2',
          [COL.type]: 'Privat',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const rows = await dryRunRows(text);

      expect(rows[0]).toMatchObject({
        row_no: 1,
        external_id: 'K-1',
        action: ImportRowAction.CREATE,
        normalized_json: {
          external_id: 'K-1',
          type: 'COMPANY',
          company_name: 'Autohaus Muster',
          first_name: '',
          last_name: '',
          email: 'info@muster.at',
          phone: '+43 1',
          vat_id: null,
          address_street: 'Hauptstr. 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
      });
      expect(rows[1]).toMatchObject({
        row_no: 2,
        external_id: 'K-2',
        action: ImportRowAction.CREATE,
        normalized_json: {
          external_id: 'K-2',
          type: 'PRIVATE',
          company_name: null,
          first_name: 'Anna',
          last_name: 'Berger',
          email: null,
          address_country: null,
        },
      });
    });

    it('rejects rows without any name with IMPORT_CUSTOMER_NAME_REQUIRED', async () => {
      const text = csvOf(withCells({ [COL.externalId]: 'K-3' }));

      const [row] = await dryRunRows(text);

      expect(row).toMatchObject({
        row_no: 1,
        action: ImportRowAction.ERROR,
        errors_json: [
          expect.objectContaining({ code: 'IMPORT_CUSTOMER_NAME_REQUIRED' }),
        ],
        normalized_json: Prisma.JsonNull,
      });
    });

    it('rejects rows without an external id with IMPORT_EXTERNAL_ID_REQUIRED', async () => {
      const text = csvOf(
        withCells({
          [COL.type]: 'Privat',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [row] = await dryRunRows(text);

      expect(row).toMatchObject({
        row_no: 1,
        external_id: '',
        action: ImportRowAction.ERROR,
        entity_id: null,
        errors_json: [
          {
            code: 'IMPORT_EXTERNAL_ID_REQUIRED',
            message: 'external_id is required',
            field: 'external_id',
          },
        ],
        normalized_json: Prisma.JsonNull,
      });
    });

    it('flags a repeated external id in the file against the first row', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
        withCells({
          [COL.externalId]: 'K-1',
          [COL.firstName]: 'Bruno',
          [COL.lastName]: 'Huber',
        }),
      );

      const [first, second] = await dryRunRows(text);

      expect(first.action).toBe(ImportRowAction.CREATE);
      expect(second).toMatchObject({
        row_no: 2,
        external_id: 'K-1',
        action: ImportRowAction.ERROR,
        errors_json: [
          {
            code: IMPORT_ERROR_CODES.DUPLICATE_EXTERNAL_ID_IN_FILE,
            message: 'Duplicate external_id in file (first seen on row 1)',
            field: 'external_id',
          },
        ],
      });
    });

    it('AUT-4311: creates a second person with the same email and keeps it', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.email]: 'familie@x.at',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Mayr',
        }),
        withCells({
          [COL.externalId]: 'K-2',
          [COL.email]: 'familie@x.at',
          [COL.firstName]: 'Bernd',
          [COL.lastName]: 'Mayr',
        }),
      );

      const [first, second] = await dryRunRows(text);

      expect(first.normalized_json).toMatchObject({ email: 'familie@x.at' });
      expect(second).toMatchObject({
        action: ImportRowAction.CREATE,
        warnings_json: [
          expect.objectContaining({ code: 'CUSTOMER_EMAIL_IN_USE' }),
        ],
        normalized_json: expect.objectContaining({
          email: 'familie@x.at',
          email_match: {
            name: 'Anna Mayr',
            external_id: 'K-1',
            email: 'familie@x.at',
            customer_id: null,
            selectable: false,
          },
        }),
      });
    });

    it('AUT-4311: keeps both new customers with the same name and email and reports it', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.email]: 'dup@x.at',
          [COL.firstName]: 'A',
          [COL.lastName]: 'B',
        }),
        withCells({
          [COL.externalId]: 'K-2',
          [COL.email]: 'DUP@x.at',
          [COL.firstName]: 'A',
          [COL.lastName]: 'B',
        }),
      );

      const [, second] = await dryRunRows(text);

      expect(second).toMatchObject({
        row_no: 2,
        action: ImportRowAction.CREATE,
        warnings_json: expect.arrayContaining([
          expect.objectContaining({ code: 'CUSTOMER_EMAIL_IN_USE' }),
        ]),
        normalized_json: expect.objectContaining({ email: 'dup@x.at' }),
      });
    });

    it('imports an invalid UID without it and a warning, unless invalid_vat_as_error is set', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.vatId]: 'ATX123',
          [COL.country]: 'AT',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [lenient] = await dryRunRows(text);
      expect(lenient).toMatchObject({
        action: ImportRowAction.CREATE,
        warnings_json: [
          {
            code: 'CUSTOMER_VAT_ID_INVALID',
            message:
              'vat_id is not a valid AT/DE VAT identifier format; imported without UID',
            field: 'vat_id',
          },
        ],
        normalized_json: expect.objectContaining({ vat_id: null }),
      });

      h.prisma.importJob.create.mockClear();
      const [strict] = await dryRunRows(text, { invalid_vat_as_error: true });
      expect(strict).toMatchObject({
        action: ImportRowAction.ERROR,
        errors_json: [
          {
            code: 'CUSTOMER_VAT_ID_INVALID',
            message: 'vat_id is not a valid AT/DE VAT identifier format',
            field: 'vat_id',
          },
        ],
        warnings_json: Prisma.JsonNull,
      });
    });

    it('ignores consent columns and says so as a warning on every row', async () => {
      const text =
        'Kunden-Nr;Vorname;Nachname;Newsletter\nK-1;Anna;Berger;ja\n';

      const [row] = await dryRunRows(text);

      expect(row).toMatchObject({
        action: ImportRowAction.CREATE,
        warnings_json: [
          {
            code: 'IMPORT_CONSENT_COLUMN_IGNORED',
            message: 'Consent/marketing column "Newsletter" is ignored',
            field: 'Newsletter',
          },
        ],
      });
    });

    it('warns about a possible duplicate when a new name matches an existing customer', async () => {
      h.prisma.customer.findMany.mockResolvedValue([existingCustomer()]);
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-9',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [row] = await dryRunRows(text);

      expect(row).toMatchObject({
        action: ImportRowAction.CREATE,
        warnings_json: [
          {
            code: 'IMPORT_POSSIBLE_DUPLICATE',
            message: 'A row or existing record may be a duplicate by name',
          },
        ],
      });
    });

    it('matches an existing customer by email and skips it, warning when fields differ', async () => {
      h.prisma.customer.findMany.mockResolvedValue([
        existingCustomer({ email: 'anna@example.com', phone: '111' }),
      ]);
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-9',
          [COL.email]: 'Anna@Example.com',
          [COL.phone]: '222',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [row] = await dryRunRows(text);

      expect(row).toMatchObject({
        action: ImportRowAction.SKIP,
        entity_id: 'cust-1',
        warnings_json: [
          {
            code: 'IMPORT_EXISTING_NOT_UPDATED',
            message: 'Existing customer matched but update_existing is false',
          },
        ],
      });
    });

    it('prefers an external id mapping over an email match', async () => {
      h.prisma.externalIdMapping.findMany.mockResolvedValue([
        { external_id: 'K-1', entity_id: 'cust-1' },
      ]);
      h.prisma.customer.findMany.mockResolvedValue([
        existingCustomer({ id: 'cust-1', email: 'other@x.at', phone: '111' }),
        existingCustomer({ id: 'cust-2', email: 'anna@x.at' }),
      ]);
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.email]: 'anna@x.at',
          [COL.phone]: '222',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [row] = await dryRunRows(text, { update_existing: true });

      expect(row).toMatchObject({
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-1',
      });
    });

    it('treats a difference in empty fields as unchanged under fill_empty_only', async () => {
      h.prisma.customer.findMany.mockResolvedValue([
        existingCustomer({
          email: 'anna@x.at',
          phone: '111',
          address_country: 'AT',
        }),
      ]);
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.email]: 'anna@x.at',
          [COL.phone]: '222',
          [COL.country]: 'AT',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [filled] = await dryRunRows(text, {
        update_existing: true,
        fill_empty_only: true,
      });
      expect(filled).toMatchObject({
        action: ImportRowAction.SKIP,
        entity_id: 'cust-1',
      });

      h.prisma.importJob.create.mockClear();
      const [overwrite] = await dryRunRows(text, { update_existing: true });
      expect(overwrite).toMatchObject({
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-1',
      });
    });

    it('skips an existing customer that is already identical when update_existing is set', async () => {
      h.prisma.customer.findMany.mockResolvedValue([
        existingCustomer({ email: 'anna@x.at', phone: '111' }),
      ]);
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.email]: 'anna@x.at',
          [COL.phone]: '111',
          [COL.firstName]: 'Anna',
          [COL.lastName]: 'Berger',
        }),
      );

      const [row] = await dryRunRows(text, { update_existing: true });

      expect(row).toMatchObject({
        action: ImportRowAction.SKIP,
        entity_id: 'cust-1',
        warnings_json: Prisma.JsonNull,
      });
    });

    it('scopes the dry-run lookups to the caller tenant and source system', async () => {
      const text = csvOf(
        withCells({
          [COL.externalId]: 'K-1',
          [COL.firstName]: 'A',
          [COL.lastName]: 'B',
        }),
      );

      await dryRunRows(text);

      expect(h.prisma.externalIdMapping.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          entity_type: ImportEntityType.CUSTOMER,
          source_system: SOURCE_SYSTEM,
        },
      });
      expect(h.prisma.customer.findMany).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID },
        omit: REVEAL_CUSTOMER_PHONES,
      });
    });
  });

  describe('apply', () => {
    const createRow = (
      rowNo: number,
      externalId: string,
      normalized: Record<string, unknown>,
    ) =>
      jobRowRecord({
        row_no: rowNo,
        action: ImportRowAction.CREATE,
        external_id: externalId,
        normalized_json: { external_id: externalId, ...normalized },
      });

    beforeEach(() => {
      h.prisma.externalIdMapping.findFirst.mockResolvedValue(null);
      h.prisma.externalIdMapping.create.mockResolvedValue({});
      h.prisma.externalIdMapping.upsert.mockResolvedValue({});
      h.prisma.customer.create.mockResolvedValue({
        id: 'cust-new',
        type: 'COMPANY',
        company_name: 'Autohaus Muster',
        first_name: 'Autohaus Muster',
        last_name: 'Autohaus Muster',
        email: 'info@muster.at',
        phone: null,
        vat_id: null,
        address_street: null,
        address_zip: null,
        address_city: null,
        address_country: 'AT',
      });
    });

    it.each(['AT', 'DE'])(
      'creates the customer from the planned row, defaults the country to the company country %s and maps the external id',
      async (companyCountry) => {
        h.prisma.site.findFirst.mockResolvedValue({
          legal_entity: { country_iso: companyCountry },
        });
        arrangeApply(
          h,
          importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
          [
            createRow(1, 'K-1', {
              type: 'COMPANY',
              company_name: 'Autohaus Muster',
              first_name: 'Autohaus Muster',
              last_name: 'Autohaus Muster',
              email: 'info@muster.at',
              phone: null,
              vat_id: null,
              address_street: null,
              address_zip: null,
              address_city: null,
              address_country: null,
            }),
          ],
        );

        await h.service.applyJob(JOB_ID);

        expect(h.prisma.externalIdMapping.findFirst).toHaveBeenCalledWith({
          where: {
            tenant_id: TENANT_ID,
            entity_type: ImportEntityType.CUSTOMER,
            source_system: SOURCE_SYSTEM,
            external_id: 'K-1',
          },
        });
        expect(h.prisma.customer.create).toHaveBeenCalledWith({
          data: {
            tenant_id: TENANT_ID,
            type: 'COMPANY',
            company_name: 'Autohaus Muster',
            first_name: 'Autohaus Muster',
            last_name: 'Autohaus Muster',
            email: 'info@muster.at',
            phone: null,
            phone_digits: null,
            phone_kind: null,
            phone_note: null,
            further_phones: [],
            further_phone_digits: null,
            vat_id: null,
            address_street: null,
            address_zip: null,
            address_city: null,
            address_country: companyCountry,
          },
        });
        expect(h.prisma.externalIdMapping.create).toHaveBeenCalledWith({
          data: {
            tenant_id: TENANT_ID,
            entity_type: ImportEntityType.CUSTOMER,
            source_system: SOURCE_SYSTEM,
            external_id: 'K-1',
            entity_id: 'cust-new',
            first_seen_import_job_id: JOB_ID,
          },
        });
      },
    );

    it('writes a Customer CREATE audit entry with the new snapshot and no diff', async () => {
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [
          createRow(1, 'K-1', {
            first_name: 'Autohaus Muster',
            last_name: 'Autohaus Muster',
          }),
        ],
      );

      await h.service.applyJob(JOB_ID);

      expect(h.prisma.auditLog.create).toHaveBeenCalledWith({
        data: {
          tenant_id: TENANT_ID,
          entity_type: 'Customer',
          entity_id: 'cust-new',
          action: AuditLogAction.CREATE,
          actor_user_id: ACTOR_DB_ID,
          actor_role: 'ADMIN',
          actor_type: 'USER',
          source: 'import',
          before: Prisma.JsonNull,
          // AUT-2665: personal customer fields keep their name and a marker, never a value.
          after: {
            type: 'COMPANY',
            company_name: AUDIT_OMITTED_MARKER,
            first_name: AUDIT_OMITTED_MARKER,
            last_name: AUDIT_OMITTED_MARKER,
            email: AUDIT_OMITTED_MARKER,
            phone: AUDIT_OMITTED_MARKER,
            vat_id: AUDIT_OMITTED_MARKER,
            address_street: AUDIT_OMITTED_MARKER,
            address_zip: AUDIT_OMITTED_MARKER,
            address_city: AUDIT_OMITTED_MARKER,
            address_country: AUDIT_OMITTED_MARKER,
            salutation: AUDIT_OMITTED_MARKER,
            title: AUDIT_OMITTED_MARKER,
            title_suffix: AUDIT_OMITTED_MARKER,
            letter_salutation: AUDIT_OMITTED_MARKER,
            block_reason: AUDIT_OMITTED_MARKER,
            payment_terms_text: AUDIT_OMITTED_MARKER,
            importJobId: JOB_ID,
          },
          diff: Prisma.JsonNull,
        },
      });
    });

    it('updates an existing customer, filling only empty fields, and re-points its mapping', async () => {
      const before = existingCustomer({
        id: 'cust-1',
        email: 'old@x.at',
        phone: null,
        address_street: 'Alt 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      });
      h.prisma.customer.findFirst.mockResolvedValue(before);
      h.prisma.customer.update.mockResolvedValue({ ...before, phone: '555' });
      arrangeApply(
        h,
        importJobRecord({
          entity_type: ImportEntityType.CUSTOMER,
          options_json: { update_existing: true, fill_empty_only: true },
        }),
        [
          jobRowRecord({
            row_no: 1,
            action: ImportRowAction.UPDATE,
            entity_id: 'cust-1',
            external_id: 'K-1',
            normalized_json: {
              external_id: 'K-1',
              type: 'PRIVATE',
              company_name: null,
              first_name: 'Anna',
              last_name: 'Berger',
              email: 'new@x.at',
              phone: '555',
              vat_id: null,
              address_street: null,
              address_zip: null,
              address_city: null,
              address_country: 'AT',
            },
          }),
        ],
      );

      await h.service.applyJob(JOB_ID);

      expect(h.prisma.customer.update).toHaveBeenCalledWith({
        where: { id: 'cust-1' },
        data: {
          phone: '555',
          phone_digits: '555',
          phone_kind: null,
          phone_note: null,
          further_phones: [],
          further_phone_digits: null,
        },
        omit: REVEAL_CUSTOMER_PHONES,
      });
      expect(h.prisma.externalIdMapping.upsert).toHaveBeenCalledWith({
        where: {
          tenant_id_entity_type_source_system_external_id: {
            tenant_id: TENANT_ID,
            entity_type: ImportEntityType.CUSTOMER,
            source_system: SOURCE_SYSTEM,
            external_id: 'K-1',
          },
        },
        create: {
          tenant_id: TENANT_ID,
          entity_type: ImportEntityType.CUSTOMER,
          source_system: SOURCE_SYSTEM,
          external_id: 'K-1',
          entity_id: 'cust-1',
          first_seen_import_job_id: JOB_ID,
        },
        update: { entity_id: 'cust-1' },
      });
      expect(h.prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_type: 'Customer',
          entity_id: 'cust-1',
          action: AuditLogAction.UPDATE,
          diff: {
            phone: {
              before: AUDIT_OMITTED_MARKER,
              after: AUDIT_OMITTED_MARKER,
            },
          },
        }),
      });
    });

    it('marks a CREATE row ROW_STALE when its external id was mapped after the preview', async () => {
      h.prisma.externalIdMapping.findFirst.mockResolvedValue({ id: 'map-1' });
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [createRow(1, 'K-1', { first_name: 'Anna', last_name: 'Berger' })],
      );

      const result = await h.service.applyJob(JOB_ID);

      expect(h.prisma.customer.create).not.toHaveBeenCalled();
      expect(h.prisma.importJobRow.update).toHaveBeenCalledWith({
        where: {
          tenant_id_import_job_id_row_no: {
            tenant_id: TENANT_ID,
            import_job_id: JOB_ID,
            row_no: 1,
          },
        },
        data: {
          action: ImportRowAction.ERROR,
          errors_json: [
            {
              code: IMPORT_ERROR_CODES.ROW_STALE,
              message: 'Import row plan is stale',
            },
          ],
        },
      });
      expect(result).toMatchObject({
        status: ImportJobStatus.APPLIED,
        totals: { error: 1 },
      });
    });

    it('marks an UPDATE row ROW_STALE when the customer was deleted after the preview', async () => {
      h.prisma.customer.findFirst.mockResolvedValue(null);
      arrangeApply(
        h,
        importJobRecord({
          entity_type: ImportEntityType.CUSTOMER,
          options_json: { update_existing: true },
        }),
        [
          jobRowRecord({
            row_no: 1,
            action: ImportRowAction.UPDATE,
            entity_id: 'cust-gone',
            external_id: 'K-1',
            normalized_json: { external_id: 'K-1', first_name: 'Anna' },
          }),
        ],
      );

      await h.service.applyJob(JOB_ID);

      expect(h.prisma.customer.update).not.toHaveBeenCalled();
      expect(h.prisma.importJobRow.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            action: ImportRowAction.ERROR,
            errors_json: [
              {
                code: IMPORT_ERROR_CODES.ROW_STALE,
                message: 'Import row plan is stale',
              },
            ],
          },
        }),
      );
    });

    it('fails the job when a row write hits a non-row-level error', async () => {
      h.prisma.customer.create.mockRejectedValue(new Error('Connection lost'));
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [createRow(1, 'K-1', { first_name: 'Anna', last_name: 'Berger' })],
      );

      await expect(h.service.applyJob(JOB_ID)).rejects.toThrow(
        'Connection lost',
      );

      expect(h.prisma.importJobRow.update).not.toHaveBeenCalled();
      expect(h.prisma.importJob.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: ImportJobStatus.FAILED }),
        }),
      );
    });

    it('defers a P2034 instead of failing the job in the same attempt', async () => {
      h.prisma.customer.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('serialization', {
          code: 'P2034',
          clientVersion: 'test',
        }),
      );
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [createRow(1, 'K-1', { first_name: 'Anna', last_name: 'Berger' })],
      );

      const result = await h.service.applyJob(JOB_ID);
      expect(result.status).toBe(ImportJobStatus.APPLYING);
      expect(h.prisma.importJobRow.update).not.toHaveBeenCalled();
    }, 60_000);

    it('fails the job with the totals so far when recording a row error itself fails', async () => {
      h.prisma.customer.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [createRow(1, 'K-1', { first_name: 'Anna', last_name: 'Berger' })],
      );
      // arrangeApply resets importJobRow.update, so the failure is armed after it.
      h.prisma.importJobRow.update.mockRejectedValue(
        new Error('db unavailable'),
      );

      await expect(h.service.applyJob(JOB_ID)).rejects.toThrow(
        'db unavailable',
      );

      expect(h.prisma.importJob.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: JOB_ID }),
          data: expect.objectContaining({
            status: ImportJobStatus.FAILED,
          }),
        }),
      );
    });

    it('counts SKIP and ERROR rows without writing anything for them', async () => {
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [
          jobRowRecord({
            row_no: 1,
            action: ImportRowAction.SKIP,
            external_id: 'K-1',
          }),
          jobRowRecord({
            row_no: 2,
            action: ImportRowAction.ERROR,
            external_id: 'K-2',
          }),
        ],
      );

      await h.service.applyJob(JOB_ID);

      expect(h.prisma.customer.create).not.toHaveBeenCalled();
      expect(h.prisma.customer.update).not.toHaveBeenCalled();
      expect(h.prisma.externalIdMapping.create).not.toHaveBeenCalled();
      expect(h.prisma.importJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            totals_json: { rows: 2, create: 0, update: 0, skip: 1, error: 1 },
          }),
        }),
      );
    });

    it('runs one transaction per customer row plus one for persisted final totals', async () => {
      arrangeApply(
        h,
        importJobRecord({ entity_type: ImportEntityType.CUSTOMER }),
        [
          createRow(1, 'K-1', { first_name: 'Anna', last_name: 'Berger' }),
          createRow(2, 'K-2', { first_name: 'Bruno', last_name: 'Huber' }),
        ],
      );

      await h.service.applyJob(JOB_ID);

      expect(h.prisma.$transaction).toHaveBeenCalledTimes(4);
    });
  });
});

describe('customer import and the estimate email confirmation', () => {
  const h = setupImportHarness();

  const CURRENT = {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Anna',
    last_name: 'Berger',
    phone: null,
    vat_id: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
  };

  function arrangeOverwrite(email: string, phone: string | null) {
    arrangeApply(
      h,
      importJobRecord({
        entity_type: ImportEntityType.CUSTOMER,
        options_json: { update_existing: true, fill_empty_only: false },
      }),
      [
        jobRowRecord({
          row_no: 1,
          action: ImportRowAction.UPDATE,
          entity_id: 'cust-1',
          external_id: 'K-1',
          normalized_json: { external_id: 'K-1', ...CURRENT, email, phone },
        }),
      ],
    );
  }

  beforeEach(() => {
    h.prisma.externalIdMapping.findFirst.mockResolvedValue(null);
    h.prisma.externalIdMapping.create.mockResolvedValue({});
    h.prisma.externalIdMapping.upsert.mockResolvedValue({});
    h.prisma.customer.findFirst.mockResolvedValue({
      id: 'cust-1',
      ...CURRENT,
      email: 'old@x.at',
      further_phones: [],
    });
    h.prisma.customer.update.mockResolvedValue({ id: 'cust-1' });
  });

  it('withdraws the confirmation when the overwriting update changes the address', async () => {
    arrangeOverwrite('neu@x.at', null);

    await h.service.applyJob(JOB_ID);

    expect(h.prisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'cust-1' },
      data: expect.objectContaining({
        email: 'neu@x.at',
        contact_email_ok: false,
      }),
      omit: REVEAL_CUSTOMER_PHONES,
    });
  });

  it('keeps the confirmation when the update leaves the address as it was', async () => {
    arrangeOverwrite('old@x.at', '555');

    await h.service.applyJob(JOB_ID);

    const data = h.prisma.customer.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ phone: '555' });
    expect(data).not.toHaveProperty('contact_email_ok');
  });
});

describe('customer import GDPR apply & incadea option default (AUT-632)', () => {
  const h = setupImportHarness();

  it('defaults gdpr_activity_filter to true for incadea sources and allows explicit off', async () => {
    const csv = csvOf(
      withCells({
        [COL.externalId]: 'K-1',
        [COL.type]: 'PRIVATE',
        [COL.firstName]: 'Max',
        [COL.lastName]: 'Muster',
      }),
    );
    h.prisma.externalIdMapping.findMany.mockResolvedValue([]);
    h.prisma.customer.findMany.mockResolvedValue([]);
    h.prisma.importJob.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        importJobRecord({
          entity_type: ImportEntityType.CUSTOMER,
          source_system: String(data.source_system),
          options_json: data.options_json,
        }),
    );

    const incadeaDefault = await h.service.createDryRunFromUpload(
      dryRunParams(ImportEntityType.CUSTOMER, csv, {
        sourceSystem: 'incadea',
        mappingJson: MAPPING,
        optionsJson: {},
      }),
    );
    expect(incadeaDefault.options).toMatchObject({
      gdpr_activity_filter: true,
    });

    const incadeaOff = await h.service.createDryRunFromUpload(
      dryRunParams(ImportEntityType.CUSTOMER, csv, {
        sourceSystem: 'incadea',
        mappingJson: MAPPING,
        optionsJson: { gdpr_activity_filter: false },
      }),
    );
    expect(incadeaOff.options).toMatchObject({
      gdpr_activity_filter: false,
    });
  });

  it('applies legacy_restricted_at and marketing-only flags without creating consent rows', async () => {
    h.prisma.externalIdMapping.findFirst.mockResolvedValue(null);
    h.prisma.externalIdMapping.create.mockResolvedValue({});
    h.prisma.customer.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'cust-restricted-1',
        ...data,
      }),
    );
    h.prisma.legalEntity.findMany.mockResolvedValue([{ id: 'le-1' }]);
    h.prisma.customerCommunicationState.upsert.mockResolvedValue({});

    arrangeApply(
      h,
      importJobRecord({
        entity_type: ImportEntityType.CUSTOMER,
        source_system: 'incadea',
        options_json: { gdpr_activity_filter: true },
      }),
      [
        jobRowRecord({
          row_no: 1,
          action: ImportRowAction.CREATE,
          external_id: 'K-RESTR',
          normalized_json: {
            external_id: 'K-RESTR',
            type: 'PRIVATE',
            company_name: null,
            first_name: 'Old',
            last_name: 'Customer',
            email: 'old@example.invalid',
            phone: null,
            vat_id: null,
            address_street: null,
            address_zip: null,
            address_city: null,
            address_country: 'AT',
            legacy_restricted: true,
            legacy_restricted_reason: 'GDPR_INACTIVE_3Y',
            privacy_objection: true,
            mail_stop: true,
          },
        }),
      ],
    );

    await h.service.applyJob(JOB_ID);

    expect(h.prisma.customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        legacy_restricted_at: expect.any(Date),
        legacy_restricted_reason: 'GDPR_INACTIVE_3Y',
        custom_fields: {
          privacy_objection: true,
          mail_stop: true,
          mail_stop_origin: 'IMPORT',
          mail_stop_at: expect.any(String),
          privacy_objection_origin: 'IMPORT',
          privacy_objection_at: expect.any(String),
        },
      }),
    });
    expect(h.prisma.customerCommunicationState.upsert).not.toHaveBeenCalled();
    expect(h.prisma.customerConsent.create).not.toHaveBeenCalled();
  });
  describe('before snapshot of a restricting UPDATE row (AUT-2242)', () => {
    async function applyUpdate(
      before: Record<string, unknown>,
      restricted: boolean,
    ) {
      h.prisma.customer.findFirst.mockResolvedValue(before);
      h.prisma.customer.update.mockResolvedValue(before);
      arrangeApply(
        h,
        importJobRecord({
          entity_type: ImportEntityType.CUSTOMER,
          source_system: 'incadea',
          options_json: { update_existing: true, gdpr_activity_filter: true },
        }),
        [
          jobRowRecord({
            row_no: 1,
            action: ImportRowAction.UPDATE,
            entity_id: 'cust-1',
            external_id: 'K-1',
            normalized_json: {
              external_id: 'K-1',
              type: 'PRIVATE',
              company_name: null,
              first_name: 'Anna',
              last_name: 'Berger',
              email: null,
              phone: null,
              vat_id: null,
              address_street: null,
              address_zip: null,
              address_city: null,
              address_country: null,
              ...(restricted
                ? {
                    legacy_restricted: true,
                    legacy_restricted_reason: 'GDPR_INACTIVE_3Y',
                  }
                : {}),
            },
          }),
        ],
      );
      await h.service.applyJob(JOB_ID);
      return h.prisma.importJobRow.update.mock.calls[0][0].data
        .before_snapshot_json as Record<string, unknown>;
    }

    it('records the unrestricted state when the row sets the restriction', async () => {
      const snapshot = await applyUpdate(
        existingCustomer({
          legacy_restricted_at: null,
          legacy_restricted_reason: null,
        }),
        true,
      );
      expect(snapshot).toMatchObject({
        legacy_restricted_at: null,
        legacy_restricted_reason: null,
      });
      expect(h.prisma.customer.update).toHaveBeenCalledWith({
        where: { id: 'cust-1' },
        data: expect.objectContaining({
          legacy_restricted_at: expect.any(Date),
        }),
        omit: REVEAL_CUSTOMER_PHONES,
      });
    });

    it('leaves the restriction fields out when the customer was already restricted', async () => {
      const snapshot = await applyUpdate(
        existingCustomer({
          legacy_restricted_at: new Date('2025-01-01T00:00:00Z'),
          legacy_restricted_reason: 'MANUAL',
        }),
        true,
      );
      expect(snapshot).not.toHaveProperty('legacy_restricted_at');
      expect(snapshot).not.toHaveProperty('legacy_restricted_reason');
    });

    it('leaves the restriction fields out when the row sets no restriction', async () => {
      const snapshot = await applyUpdate(
        existingCustomer({
          legacy_restricted_at: null,
          legacy_restricted_reason: null,
        }),
        false,
      );
      expect(snapshot).not.toHaveProperty('legacy_restricted_at');
      expect(snapshot).not.toHaveProperty('legacy_restricted_reason');
    });
  });
});
