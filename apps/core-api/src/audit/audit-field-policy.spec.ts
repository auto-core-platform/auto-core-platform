import { Prisma } from '@prisma/client';
import {
  AUDIT_DENIED_FIELDS,
  AUDIT_FIELD_ALLOWLIST,
  AUDIT_OMITTED_MARKER,
  applyAuditFieldPolicy,
  applyAuditFieldPolicyToDiff,
  isAuditFieldAllowed,
  isAuditLabelSuppressed,
} from './audit-field-policy.js';
import { deriveAuditEntityLabel } from './audit-entity-label.util.js';

const PII_TEXT = 'Gesundheit Max Mustermann +43 660 1234567';

const scalarFields = (model: string): string[] => {
  const entry = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
  if (!entry) throw new Error(`Unknown model ${model}`);
  return entry.fields.filter((f) => f.kind !== 'object').map((f) => f.name);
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
          const kept = isAuditFieldAllowed(model, field);
          expect(value).toBe(kept ? PII_TEXT : AUDIT_OMITTED_MARKER);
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
          'iban',
          'bic',
          'vat_id',
          'address_street',
          'address_zip',
          'address_city',
          'account_number',
        ],
        Employee: ['name', 'phonetic_codes', 'mother_language_code'],
        VehicleParty: ['notes'],
      };
      for (const [model, fields] of Object.entries(forbidden)) {
        for (const field of fields) {
          expect(isAuditFieldAllowed(model, field)).toBe(false);
        }
      }
      expect(AUDIT_DENIED_FIELDS.Vehicle).toContain('reservation_note');
    });
  });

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

  it('a model with an empty allowlist entry logs only IDs', () => {
    const tables = { allowlist: { Secret: [] }, denied: {} };
    expect(
      applyAuditFieldPolicy(
        'Secret',
        { id: 'a', tenant_id: 't', owner_id: 'o', name: 'X', vat_id: 'ATU1' },
        tables,
      ),
    ).toEqual({
      id: 'a',
      tenant_id: 't',
      owner_id: 'o',
      name: AUDIT_OMITTED_MARKER,
      vat_id: AUDIT_OMITTED_MARKER,
    });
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

  it('models without a policy are unchanged', () => {
    const row = { id: 'x', name: 'Keep' };
    expect(applyAuditFieldPolicy('Invoice', row)).toBe(row);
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
