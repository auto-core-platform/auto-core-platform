import { buildAuditChangeSet } from './audit-diff.util.js';
import {
  hasAuditFieldPolicy,
  maskAuditSnapshot,
} from './audit-field-policy.js';

const PERSONAL_VALUES = [
  'Mustermann',
  'Erika',
  'erika@example.com',
  '+43 660 1234567',
  'Hauptstrasse 1',
  '1010',
  'Wien',
  'ATU12345678',
  'Hans Huber GmbH',
];

const customerRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'cust-1',
  tenant_id: 'tenant-1',
  type: 'PRIVATE',
  first_name: 'Erika',
  last_name: 'Mustermann',
  company_name: 'Hans Huber GmbH',
  email: 'erika@example.com',
  phone: '+43 660 1234567',
  phone_digits: '436601234567',
  vat_id: 'ATU12345678',
  address_street: 'Hauptstrasse 1',
  address_zip: '1010',
  address_city: 'Wien',
  custom_fields: { note: 'Mustermann' },
  block_level: 'NONE',
  contact_email_ok: true,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

describe('audit field policy (AUT-2665)', () => {
  it('contract: no Customer audit before/after/diff carries a personal value', () => {
    const changeSet = buildAuditChangeSet(
      customerRow(),
      customerRow({
        last_name: 'Neuname',
        email: 'neu@example.com',
        block_level: 'WARN',
      }),
      'Customer',
    );
    const serialized = JSON.stringify(changeSet);
    for (const value of [...PERSONAL_VALUES, 'Neuname', 'neu@example.com']) {
      expect(serialized).not.toContain(value);
    }
    expect(changeSet.changedFields).toEqual([
      'block_level',
      'email',
      'last_name',
    ]);
    expect(changeSet.diff.email).toMatchObject({
      changed: true,
      redacted: true,
    });
    // Non-personal changes stay readable.
    expect(changeSet.diff.block_level).toEqual({
      before: 'NONE',
      after: 'WARN',
    });
    expect(changeSet.redactedFields).toEqual(
      expect.arrayContaining(['email', 'last_name', 'phone', 'address_city']),
    );
  });

  it('masks a column that has no allowlist entry (default deny)', () => {
    const { value, maskedFields } = maskAuditSnapshot('Customer', {
      id: 'cust-1',
      brand_new_column: 'secret value',
    });
    expect(value).toEqual({ id: 'cust-1', brand_new_column: '[REDACTED]' });
    expect(maskedFields).toEqual(['brand_new_column']);
  });

  it('leaves models without a policy untouched until their allowlist lands', () => {
    expect(hasAuditFieldPolicy('Vehicle')).toBe(false);
    expect(maskAuditSnapshot('Vehicle', { plate: 'W-1' }).value).toEqual({
      plate: 'W-1',
    });
  });
});
