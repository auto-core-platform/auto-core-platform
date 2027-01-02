import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  AUDIT_DENIED_FIELDS,
  AUDIT_FIELD_ALLOWLIST,
  AUTOMATIC_AUDIT_TABLES,
  AUDIT_OMITTED_MARKER,
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
  isAuditFieldAllowed,
  isAuditLabelSuppressed,
} from './audit-field-policy.js';
import { AUDITED_MODELS } from '../prisma/prisma-audit.extension.js';
import {
  AUDIT_FULL_ROW_ENTITY_TYPES,
  AUDIT_MASKED_FIELDS,
} from './audit-field-policy.js';
import { RESERVATION_AUDIT_ENTITY } from '../vehicle-stock/vehicle-reservation.js';
import { deriveAuditEntityLabel } from './audit-entity-label.util.js';

const PII_TEXT = 'Gesundheit Max Mustermann +43 660 1234567';

/** The reservation journal is not a table; these are the keys its writer may use, plus two a careless change could add. */
const VIRTUAL_COLUMNS: Record<string, string[]> = {
  [RESERVATION_AUDIT_ENTITY]: [
    'customer_id',
    'reserved_until',
    'deposit',
    'deposit_resolution',
    'note',
    'event',
    'note_changed',
    'customer_name',
    'free_text',
  ],
};

/** Markers that a writer records by name without a column (AUT-4333: advertising block inside a JSON column, AUT-4301: repeated upload). */
const MARKER_FIELDS: Record<string, string[]> = {
  Customer: ['mail_stop', 'privacy_objection'],
  SupplierEInvoiceReceipt: ['event', 'confirmations'],
};

const scalarFields = (model: string): string[] => {
  const virtual = VIRTUAL_COLUMNS[model];
  if (virtual) return virtual;
  const entry = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
  if (!entry) throw new Error(`Unknown model ${model}`);
  const columns = entry.fields
    .filter((f) => f.kind !== 'object')
    .map((f) => f.name);
  return [...columns, ...(MARKER_FIELDS[model] ?? [])];
};

describe('audit field policy (AUT-2667)', () => {
  describe('collecting contract over all controlled models', () => {
    it.each(Object.keys(AUDIT_FIELD_ALLOWLIST))(
      '%s: every allowlisted field is a real column',
      (model) => {
        const columns = scalarFields(model);
        for (const field of AUDIT_FIELD_ALLOWLIST[model]) {
          expect(columns).toContain(field);
        }
      },
    );

    it.each(Object.keys(AUDIT_FIELD_ALLOWLIST))(
      '%s: a row with personal values keeps only allowlisted values and IDs',
      (model) => {
        const row = Object.fromEntries(
          scalarFields(model).map((f) => [f, PII_TEXT]),
        );
        const result = applyAuditFieldPolicy(model, row) as Record<
          string,
          unknown
        >;
        expect(Object.keys(result)).toEqual(Object.keys(row));
        for (const [field, value] of Object.entries(result)) {
          const mask = AUDIT_MASKED_FIELDS[model]?.[field];
          const kept = isAuditFieldAllowed(model, field);
          const expected = mask ? mask(PII_TEXT) : PII_TEXT;
          expect(value).toBe(kept ? expected : AUDIT_OMITTED_MARKER);
        }
      },
    );

    it('no allowlist keeps a free-text, name or contact column', () => {
      const forbidden: Record<string, string[]> = {
        LeaveRequest: ['note', 'cancel_reason', 'reject_reason'],
        Vendor: [
          'name',
          'email',
          'phone',
          'contacts',
          'vat_id',
          'address_street',
          'address_zip',
          'address_city',
        ],
        Employee: ['name', 'phonetic_codes', 'mother_language_code'],
        VehicleParty: ['notes'],
        [RESERVATION_AUDIT_ENTITY]: ['customer_name', 'free_text'],
      };
      for (const [model, fields] of Object.entries(forbidden)) {
        for (const field of fields) {
          expect(isAuditFieldAllowed(model, field)).toBe(false);
        }
      }
      expect(AUDIT_DENIED_FIELDS.Vehicle).toContain('reservation_note');
      for (const field of ['deposit_note', 'cancel_reason']) {
        expect(isAuditFieldAllowed('VehicleOrder', field)).toBe(false);
      }
      expect(isAuditFieldAllowed('VehicleOrder', 'customer_id')).toBe(true);
    });
  });

  it.each([
    ['writers of their own', undefined],
    ['the Prisma extension', AUTOMATIC_AUDIT_TABLES],
  ])(
    'WorkshopOrder: no custom field value in rows of %s, the field name stays (AUT-4280)',
    (_writer, tables) => {
      const row = { id: 'o-1', custom_fields: { card: PII_TEXT } };

      expect(applyAuditFieldPolicy('WorkshopOrder', row, tables)).toEqual({
        id: 'o-1',
        custom_fields: AUDIT_OMITTED_MARKER,
      });
      expect(
        applyAuditFieldPolicyToDiff(
          'WorkshopOrder',
          { custom_fields: { before: {}, after: row.custom_fields } },
          tables,
        ),
      ).toEqual({
        custom_fields: {
          before: AUDIT_OMITTED_MARKER,
          after: AUDIT_OMITTED_MARKER,
        },
      });
    },
  );

  it('LeaveRequest: free text becomes marker, IDs and typed fields stay', () => {
    const result = applyAuditFieldPolicy('LeaveRequest', {
      id: 'lr-1',
      employee_id: 'emp-1',
      status: 'BOOKED',
      note: 'Chemotherapie',
      cancel_reason: 'Diagnose',
      reject_reason: 'Befund',
    });
    expect(result).toEqual({
      id: 'lr-1',
      employee_id: 'emp-1',
      status: 'BOOKED',
      note: AUDIT_OMITTED_MARKER,
      cancel_reason: AUDIT_OMITTED_MARKER,
      reject_reason: AUDIT_OMITTED_MARKER,
    });
    expect(JSON.stringify(result)).not.toMatch(/Chemo|Diagnose|Befund/);
  });

  it('a model with no entry at all logs only IDs (default-deny)', () => {
    expect(
      applyAuditFieldPolicy('SomeNewModel', {
        id: 'a',
        tenant_id: 't',
        owner_id: 'o',
        name: 'X',
        vat_id: 'ATU1',
      }),
    ).toEqual({
      id: 'a',
      tenant_id: 't',
      owner_id: 'o',
      name: AUDIT_OMITTED_MARKER,
      vat_id: AUDIT_OMITTED_MARKER,
    });
    expect(
      applyAuditFieldPolicyToDiff('SomeNewModel', {
        name: { before: 'A', after: 'B' },
      }),
    ).toEqual({
      name: { before: AUDIT_OMITTED_MARKER, after: AUDIT_OMITTED_MARKER },
    });
    expect(isAuditLabelSuppressed('SomeNewModel')).toBe(true);
  });

  it('every audited model and the reservation journal has an explicit entry', () => {
    const explicit = (type: string) =>
      type in AUDIT_FIELD_ALLOWLIST || AUDIT_FULL_ROW_ENTITY_TYPES.has(type);
    const missing = [...AUDITED_MODELS, RESERVATION_AUDIT_ENTITY].filter(
      (type) => !explicit(type),
    );
    expect(missing).toEqual([]);
  });

  it('the reservation journal keeps only IDs, dates, the deposit and markers', () => {
    const journal = applyAuditFieldPolicy(RESERVATION_AUDIT_ENTITY, {
      customer_id: 'cust-1',
      customer_name: PII_TEXT,
      reserved_until: '2026-12-12',
      deposit: '500.00',
      note: PII_TEXT,
      free_text: PII_TEXT,
    });
    expect(journal).toEqual({
      customer_id: 'cust-1',
      customer_name: AUDIT_OMITTED_MARKER,
      reserved_until: '2026-12-12',
      deposit: '500.00',
      note: AUDIT_OMITTED_MARKER,
      free_text: AUDIT_OMITTED_MARKER,
    });
    expect(
      applyAuditFieldPolicyToDiff(RESERVATION_AUDIT_ENTITY, {
        event: 'RESERVED',
        note_changed: true,
        note: PII_TEXT,
        customer_name: PII_TEXT,
      }),
    ).toEqual({
      event: 'RESERVED',
      note_changed: true,
      note: AUDIT_OMITTED_MARKER,
      customer_name: AUDIT_OMITTED_MARKER,
    });
    expect(
      applyAuditFieldPolicy(RESERVATION_AUDIT_ENTITY, {
        note: { text: PII_TEXT },
      }),
    ).toEqual({ note: AUDIT_OMITTED_MARKER });
    expect(
      applyAuditFieldPolicyToDiff(RESERVATION_AUDIT_ENTITY, {
        note: { before: null, after: PII_TEXT },
      }),
    ).toEqual({ note: { before: null, after: AUDIT_OMITTED_MARKER } });
  });

  it('Vendor bank values are written masked, never raw', () => {
    expect(Object.keys(AUDIT_MASKED_FIELDS.Vendor ?? {})).toEqual([
      'iban',
      'bic',
    ]);
    const row = applyAuditFieldPolicy('Vendor', {
      iban: 'AT611904300234573201',
      bic: 'BKAUATWW',
    });
    expect(row).toEqual({ iban: 'AT61************3201', bic: 'BKAU****' });
    expect(
      applyAuditFieldPolicyToDiff('Vendor', { iban: 'AT611904300234573201' }),
    ).toEqual({
      iban: 'AT61************3201',
    });
    expect(
      applyAuditFieldPolicyToDiff('Vendor', {
        iban: { before: null, after: 'AT611904300234573201' },
      }),
    ).toEqual({ iban: { before: null, after: 'AT61************3201' } });
  });

  it('Vehicle keeps its columns except the reservation note', () => {
    expect(
      applyAuditFieldPolicy('Vehicle', {
        id: 'v',
        plate: 'W-1',
        customer_id: 'c',
        reserved_for_customer_id: 'c2',
        reservation_note: 'Anzahlung bar',
      }),
    ).toEqual({
      id: 'v',
      plate: 'W-1',
      customer_id: 'c',
      reserved_for_customer_id: 'c2',
      reservation_note: AUDIT_OMITTED_MARKER,
    });
  });

  it.each(['Vehicle', 'VEHICLE'])(
    '%s keeps no custom field value in snapshots or diff (AUT-4647)',
    (model) => {
      const before = applyAuditFieldPolicy(model, {
        plate: 'W-1',
        custom_fields: { fleet_no: 'Alt-77' },
      });
      const diff = applyAuditFieldPolicyToDiff(model, {
        custom_fields: {
          before: { fleet_no: 'Alt-77' },
          after: { fleet_no: 'Neu-88' },
        },
      });
      expect(before).toEqual({
        plate: 'W-1',
        custom_fields: AUDIT_OMITTED_MARKER,
      });
      expect(diff).toEqual({
        custom_fields: {
          before: AUDIT_OMITTED_MARKER,
          after: AUDIT_OMITTED_MARKER,
        },
      });
      expect(isAuditLabelSuppressed(model)).toBe(false);
    },
  );

  it('models with an explicit full-row entry are unchanged', () => {
    const row = { id: 'x', name: 'Keep' };
    expect(applyAuditFieldPolicy('PurchaseOrder', row)).toBe(row);
  });

  it('AUT-4285: an invoice row keeps its snapshot but none of the frozen custom field values', () => {
    const row = {
      id: 'x',
      snapshot: {
        total_gross: '12.00',
        custom_field_blocks: [{ fields: [{ value: 'Geheim' }] }],
      },
    };
    const kept = {
      id: 'x',
      snapshot: {
        total_gross: '12.00',
        custom_field_blocks: AUDIT_OMITTED_MARKER,
      },
    };
    expect(applyAuditFieldPolicy('Invoice', row)).toEqual(kept);
    expect(
      applyAuditFieldPolicyToDiff('Invoice', {
        snapshot: { before: null, after: row.snapshot },
      }),
    ).toEqual({ snapshot: { before: null, after: kept.snapshot } });
  });

  it('diff keeps the changed field name with markers instead of values', () => {
    expect(
      applyAuditFieldPolicyToDiff('Vendor', {
        name: { before: 'A', after: 'B' },
        is_active: { before: true, after: false },
      }),
    ).toEqual({
      name: { before: AUDIT_OMITTED_MARKER, after: AUDIT_OMITTED_MARKER },
      is_active: { before: true, after: false },
    });
  });

  it.each(['Vendor', 'Employee', 'TenantMember', 'LeaveRequest'])(
    '%s never gets a name-derived entity_label',
    (model) => {
      expect(isAuditLabelSuppressed(model)).toBe(true);
      expect(
        deriveAuditEntityLabel(model, { name: 'Max Mustermann' }),
      ).toBeNull();
    },
  );
});

describe('audit field policy for Customer (AUT-2665)', () => {
  const PERSONAL = [
    'Mustermann',
    'Erika',
    'erika@example.com',
    '+43 660 1234567',
    'Hauptstrasse 1',
    'Wien',
    'ATU12345678',
    'Hans Huber GmbH',
  ];
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'cust-1',
    tenant_id: 'tenant-1',
    type: 'PRIVATE',
    first_name: 'Erika',
    last_name: 'Mustermann',
    company_name: 'Hans Huber GmbH',
    email: 'erika@example.com',
    phone: '+43 660 1234567',
    vat_id: 'ATU12345678',
    address_street: 'Hauptstrasse 1',
    address_city: 'Wien',
    custom_fields: { note: 'Mustermann' },
    block_level: 'NONE',
    ...overrides,
  });

  it('contract: no Customer before/after/diff carries a personal value', () => {
    const before = applyAuditFieldPolicy('Customer', row());
    const after = applyAuditFieldPolicy(
      'Customer',
      row({ last_name: 'Neuname', email: 'neu@example.com' }),
    );
    const diff = applyAuditFieldPolicyToDiff('Customer', {
      last_name: { before: 'Mustermann', after: 'Neuname' },
      email: { before: 'erika@example.com', after: 'neu@example.com' },
      block_level: { before: 'NONE', after: 'WARN' },
    });
    const serialized = JSON.stringify({ before, after, diff });
    for (const value of [...PERSONAL, 'Neuname', 'neu@example.com']) {
      expect(serialized).not.toContain(value);
    }
    expect(diff).toMatchObject({
      last_name: { before: AUDIT_OMITTED_MARKER, after: AUDIT_OMITTED_MARKER },
      block_level: { before: 'NONE', after: 'WARN' },
    });
    expect(before).toMatchObject({ id: 'cust-1', block_level: 'NONE' });
  });

  it('masks a new Customer column that has no allowlist entry', () => {
    expect(
      applyAuditFieldPolicy('Customer', { id: 'cust-1', brand_new: 'secret' }),
    ).toEqual({ id: 'cust-1', brand_new: AUDIT_OMITTED_MARKER });
  });

  it('writes no name-based label for customers, also for the import spelling', () => {
    expect(isAuditLabelSuppressed('Customer')).toBe(true);
    expect(isAuditLabelSuppressed('CUSTOMER')).toBe(true);
    expect(
      applyAuditFieldPolicy('CUSTOMER', { id: 'c', email: 'a@example.com' }),
    ).toEqual({ id: 'c', email: AUDIT_OMITTED_MARKER });
  });
});

describe('audit field policy: completed check-in (AUT-3907)', () => {
  const personal = [
    'Erika Mustermann',
    'Teststraße 1',
    '+43 660 1234567',
    'erika@example.com',
  ];
  const [name, street, phone, email] = personal;
  const completed = {
    id: 'check-in-1',
    workshop_order_id: 'order-1',
    status: 'COMPLETED',
    content_sha256: 'a'.repeat(64),
    signed_by_name: name,
    snapshot_json: {
      protocol: {
        customer: { name, address_street: street, phone, email },
        callback_phone: phone,
      },
    },
  };

  it('WHEN a check-in is completed THEN its audit after and diff carry no customer name, address, phone or e-mail', () => {
    const after = applyAuditFieldPolicy('WorkshopCheckIn', completed);
    const diff = applyAuditFieldPolicyToDiff('WorkshopCheckIn', {
      status: { before: 'DRAFT', after: 'COMPLETED' },
      signed_by_name: { before: null, after: completed.signed_by_name },
      snapshot_json: { before: null, after: completed.snapshot_json },
    });

    const serialized = JSON.stringify({ after, diff });
    for (const value of personal) {
      expect(serialized).not.toContain(value);
    }
    expect(after).toMatchObject({
      status: 'COMPLETED',
      content_sha256: completed.content_sha256,
      snapshot_json: AUDIT_OMITTED_MARKER,
    });
    expect(diff).toMatchObject({
      status: { before: 'DRAFT', after: 'COMPLETED' },
    });
  });
});

describe('repair order waiver (AUT-4909)', () => {
  it('WHEN the reason is written or erased THEN the automatic audit rows do not copy it', () => {
    const diff = applyAuditFieldPolicyToDiff(
      'WorkshopOrder',
      {
        repair_order_waiver_reason: { before: 'Called Erika', after: null },
        repair_order_waived_at: { before: null, after: 'then' },
      },
      AUTOMATIC_AUDIT_TABLES,
    );

    expect(JSON.stringify(diff)).not.toContain('Called Erika');
    expect(diff).toMatchObject({
      repair_order_waived_at: { before: null, after: 'then' },
    });
  });
});
