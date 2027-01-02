import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyAuditDelete,
  applyAuditUpdate,
  applyAuditUpdateMany,
  applyAuditUpsert,
} from './prisma-audit.extension.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { AUDIT_OMITTED_MARKER } from '../audit/audit-field-policy.js';

const HEALTH_NOTE = 'Chemotherapie im Klinikum';
const REJECT_REASON = 'Diagnose Burnout';
const VENDOR_NAME = 'Mustermann Autoteile GmbH';

function run<T>(fn: () => Promise<T>): Promise<T> {
  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: 'user-1',
      email: 'admin@example.com',
      tenantId: 'tenant-1',
      role: 'ADMIN',
    });
    TenantContextStorage.setRequestMeta({
      requestId: 'req-1',
      traceId: '00000000-0000-4000-8000-000000000001',
      source: 'API',
    });
    return fn();
  });
}

describe('audit field policy in the Prisma audit extension (AUT-2667)', () => {
  const auditLogCreate = vi.fn().mockResolvedValue({});
  const findFirst = vi.fn();
  const findMany = vi.fn();
  const auditLogCreateMany = vi.fn().mockResolvedValue({ count: 1 });
  let context: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    context = {
      auditLog: { create: auditLogCreate, createMany: auditLogCreateMany },
      leaveRequest: { findFirst },
      vendor: { findFirst },
      employee: { findFirst },
      tenantMember: { findFirst },
      workshopOrder: { findMany },
    };
  });

  const written = () =>
    auditLogCreate.mock.calls.map(
      (call) => (call[0] as { data: Record<string, unknown> }).data,
    );

  it('WorkshopOrder batch update: the callback number becomes a marker, other values stay (AUT-4905)', async () => {
    const order = { id: 'wo-1', tenant_id: 'tenant-1', key_tag: 'K-7' };
    findMany
      .mockResolvedValueOnce([{ ...order, callback_phone: '0316 555123' }])
      .mockResolvedValueOnce([
        { ...order, key_tag: null, callback_phone: null },
      ]);

    await run(() =>
      applyAuditUpdateMany.call(
        context,
        context,
        'WorkshopOrder',
        { where: { customer_id: 'c-1' }, data: { callback_phone: null } },
        vi.fn().mockResolvedValue({ count: 1 }),
      ),
    );

    const rows = JSON.stringify(auditLogCreateMany.mock.calls);
    expect(rows).not.toContain('0316 555123');
    expect(rows).toContain(`"callback_phone":"${AUDIT_OMITTED_MARKER}"`);
    expect(rows).toContain('"key_tag":"K-7"');
  });

  it('LeaveRequest update: free text becomes a marker, field names and IDs stay', async () => {
    findFirst.mockResolvedValue({
      id: 'lr-1',
      employee_id: 'emp-1',
      status: 'BOOKED',
      note: null,
      reject_reason: null,
    });
    const after = {
      id: 'lr-1',
      employee_id: 'emp-1',
      status: 'REJECTED',
      note: HEALTH_NOTE,
      reject_reason: REJECT_REASON,
    };

    await run(() =>
      applyAuditUpdate.call(
        context,
        context,
        'LeaveRequest',
        {
          where: { id: 'lr-1' },
          data: { status: 'REJECTED', note: HEALTH_NOTE },
        },
        vi.fn().mockResolvedValue(after),
      ),
    );

    const [row] = written();
    expect(row.entity_label).toBeNull();
    expect(row.changed_fields).toEqual(['note', 'reject_reason', 'status']);
    expect(row.after).toEqual({
      id: 'lr-1',
      employee_id: 'emp-1',
      status: 'REJECTED',
      note: AUDIT_OMITTED_MARKER,
      reject_reason: AUDIT_OMITTED_MARKER,
    });
    expect(row.diff).toEqual({
      note: { before: AUDIT_OMITTED_MARKER, after: AUDIT_OMITTED_MARKER },
      reject_reason: {
        before: AUDIT_OMITTED_MARKER,
        after: AUDIT_OMITTED_MARKER,
      },
      status: { before: 'BOOKED', after: 'REJECTED' },
    });
    expect(JSON.stringify(row)).not.toMatch(/Chemo|Burnout/);
  });

  it('a note-only edit still writes an audit row naming the field', async () => {
    findFirst.mockResolvedValue({ id: 'lr-1', note: 'alt' });

    await run(() =>
      applyAuditUpdate.call(
        context,
        context,
        'LeaveRequest',
        { where: { id: 'lr-1' }, data: { note: HEALTH_NOTE } },
        vi.fn().mockResolvedValue({ id: 'lr-1', note: HEALTH_NOTE }),
      ),
    );

    expect(written()).toHaveLength(1);
    expect(written()[0].changed_fields).toEqual(['note']);
  });

  it('LeaveRequest create via upsert and delete carry no free text', async () => {
    findFirst.mockResolvedValueOnce(null);
    await run(() =>
      applyAuditUpsert.call(
        context,
        context,
        'LeaveRequest',
        { where: { id: 'lr-2' }, create: {}, update: { note: HEALTH_NOTE } },
        vi.fn().mockResolvedValue({ id: 'lr-2', note: HEALTH_NOTE }),
      ),
    );
    findFirst.mockResolvedValueOnce({ id: 'lr-2', note: HEALTH_NOTE });
    await run(() =>
      applyAuditDelete.call(
        context,
        context,
        'LeaveRequest',
        { where: { id: 'lr-2' } },
        vi.fn().mockResolvedValue({ id: 'lr-2', note: HEALTH_NOTE }),
      ),
    );

    const rows = written();
    expect(rows.map((row) => row.action)).toEqual(['CREATE', 'DELETE']);
    expect(rows[0].after).toEqual({ id: 'lr-2', note: AUDIT_OMITTED_MARKER });
    expect(rows[1].before).toEqual({ id: 'lr-2', note: AUDIT_OMITTED_MARKER });
    expect(JSON.stringify(rows)).not.toContain('Chemo');
  });

  it.each([
    ['Vendor', { id: 'x-1', name: VENDOR_NAME, iban: 'AT611904300234573201' }],
    ['Employee', { id: 'x-1', name: VENDOR_NAME, role: 'MECHANIC' }],
    ['TenantMember', { id: 'x-1', user_id: 'u-1', role: 'ADMIN' }],
  ])(
    '%s: no name in entity_label, none in the row values',
    async (model, row) => {
      findFirst.mockResolvedValue({ ...row, name: 'Alt', iban: 'AT00' });

      await run(() =>
        applyAuditUpdate.call(
          context,
          context,
          model,
          { where: { id: 'x-1' }, data: { name: VENDOR_NAME } },
          vi.fn().mockResolvedValue(row),
        ),
      );

      const [logged] = written();
      expect(logged.entity_label).toBeNull();
      expect(JSON.stringify(logged)).not.toContain(VENDOR_NAME);
    },
  );
});
