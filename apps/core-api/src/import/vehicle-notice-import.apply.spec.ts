import type { Prisma, VehicleNotice } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { ImportAuditWriter } from './import-audit.writer.js';
import {
  applyVehicleNoticeImportRow,
  type NoticeApplyContext,
} from './vehicle-notice-import.apply.js';

const storedNotice = (
  overrides: Partial<VehicleNotice> = {},
): VehicleNotice => ({
  id: 'notice-1',
  tenant_id: 'tenant-a',
  vehicle_id: 'vehicle-1',
  type: 'CAMPAIGN',
  title: 'Synthetic campaign',
  status: 'OPEN',
  source: 'LEGACY_IMPORT',
  body: null,
  due_date: null,
  due_mileage: null,
  external_ref: 'SYN-CAMP-1',
  created_by_user_id: null,
  resolved_at: null,
  resolved_by_user_id: null,
  resolved_workshop_order_id: null,
  resolution_reason: null,
  resolution_note: null,
  createdAt: new Date('2020-01-01T00:00:00Z'),
  updatedAt: new Date('2020-01-01T00:00:00Z'),
  ...overrides,
});

function setup(
  options: {
    notice?: VehicleNotice | null;
    vehicle?: boolean;
    count?: number;
  } = {},
) {
  const audits: Prisma.AuditLogUncheckedCreateInput[] = [];
  const created: Prisma.VehicleNoticeUncheckedCreateInput[] = [];
  const updates: Prisma.VehicleNoticeUpdateManyMutationInput[] = [];
  const tx = {
    vehicle: {
      findFirst: async () =>
        options.vehicle === false ? null : { id: 'vehicle-1' },
    },
    vehicleNotice: {
      create: async ({
        data,
      }: {
        data: Prisma.VehicleNoticeUncheckedCreateInput;
      }) => {
        created.push(data);
        return storedNotice({
          id: 'notice-new',
          type: data.type,
          status: data.status ?? 'OPEN',
          external_ref: data.external_ref ?? null,
        });
      },
      findFirst: async () =>
        options.notice === undefined ? storedNotice() : options.notice,
      updateMany: async ({
        data,
      }: {
        data: Prisma.VehicleNoticeUpdateManyMutationInput;
      }) => {
        updates.push(data);
        return { count: options.count ?? 1 };
      },
    },
    externalIdMapping: { create: async () => ({}) },
    importJobRow: { update: async () => ({}) },
    auditLog: {
      create: async ({
        data,
      }: {
        data: Prisma.AuditLogUncheckedCreateInput;
      }) => {
        audits.push(data);
        return data;
      },
    },
  } as unknown as Prisma.TransactionClient;
  const tenantContext = {
    getAuthenticatedUser: () => ({
      email: 'synthetic@example.com',
      role: 'ADMIN',
    }),
  } as unknown as TenantContextService;
  const ctx = (jobOptions: Prisma.JsonObject = {}): NoticeApplyContext => ({
    tenantId: 'tenant-a',
    actorUserId: 'user-1',
    job: {
      id: 'job-1',
      source_system: 'synthetic-import',
      options_json: jobOptions,
    },
    audit: new ImportAuditWriter(tenantContext),
  });
  return { tx, ctx, audits, created, updates };
}

const payload = {
  vehicle_id: 'vehicle-1',
  type: 'CAMPAIGN',
  title: 'Synthetic campaign',
  body: null,
  status: 'OPEN',
  due_date: null,
  due_mileage: null,
  external_ref: 'SYN-CAMP-1',
  resolved_at: null,
};

describe('applyVehicleNoticeImportRow', () => {
  it('creates a legacy notice without a resolver or order and audits it', async () => {
    const { tx, ctx, audits, created } = setup();

    await applyVehicleNoticeImportRow(tx, ctx(), {
      row_no: 1,
      action: 'CREATE',
      entity_id: null,
      external_id: 'NOTICE-1',
      normalized_json: payload,
    } as never);

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      tenant_id: 'tenant-a',
      source: 'LEGACY_IMPORT',
      status: 'OPEN',
      external_ref: 'SYN-CAMP-1',
    });
    expect(created[0]).not.toHaveProperty('resolved_by_user_id');
    expect(created[0]).not.toHaveProperty('resolved_workshop_order_id');
    expect(audits).toHaveLength(1);
    expect(audits[0].entity_type).toBe('VehicleNotice');
  });

  it('creates a resolved notice with its resolution time', async () => {
    const { tx, ctx, created } = setup();

    await applyVehicleNoticeImportRow(tx, ctx(), {
      row_no: 2,
      action: 'CREATE',
      entity_id: null,
      external_id: 'NOTICE-2',
      normalized_json: {
        ...payload,
        status: 'DONE',
        resolved_at: '2020-02-01T10:00:00.000Z',
      },
    } as never);

    expect(created[0].status).toBe('DONE');
    expect(created[0].resolved_at).toEqual(
      new Date('2020-02-01T10:00:00.000Z'),
    );
  });

  it('marks the row stale when the vehicle is gone', async () => {
    const { tx, ctx } = setup({ vehicle: false });

    await expect(
      applyVehicleNoticeImportRow(tx, ctx(), {
        row_no: 1,
        action: 'CREATE',
        entity_id: null,
        external_id: 'NOTICE-1',
        normalized_json: payload,
      } as never),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
  });

  it('moves an open notice to done with update_existing and audits before and after', async () => {
    const { tx, ctx, audits, updates } = setup();

    await applyVehicleNoticeImportRow(tx, ctx({ update_existing: true }), {
      row_no: 3,
      action: 'UPDATE',
      entity_id: 'notice-1',
      external_id: 'NOTICE-1',
      normalized_json: {
        ...payload,
        status: 'DONE',
        resolved_at: '2020-03-01T08:00:00.000Z',
      },
    } as never);

    expect(updates[0].status).toBe('DONE');
    expect(updates[0].resolved_at).toEqual(
      new Date('2020-03-01T08:00:00.000Z'),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('UPDATE');
    expect(audits[0].before).toMatchObject({ status: 'OPEN' });
  });

  it('keeps the title of a planned notice and drops its order link when the import closes it', async () => {
    const { tx, ctx, updates } = setup({
      notice: storedNotice({ resolved_workshop_order_id: 'order-1' }),
    });

    await applyVehicleNoticeImportRow(tx, ctx({ update_existing: true }), {
      row_no: 4,
      action: 'UPDATE',
      entity_id: 'notice-1',
      external_id: 'NOTICE-1',
      normalized_json: {
        ...payload,
        title: 'Renamed in the source system',
        status: 'DONE',
        resolved_at: '2020-03-01T08:00:00.000Z',
      },
    } as never);

    expect(updates[0].title).toBeUndefined();
    expect(updates[0]).toMatchObject({
      status: 'DONE',
      resolved_workshop_order_id: null,
      resolution_reason: null,
      resolution_note: null,
    });
  });

  it('keeps the planned order link while the import leaves the notice open', async () => {
    const { tx, ctx, updates } = setup({
      notice: storedNotice({ resolved_workshop_order_id: 'order-1' }),
    });

    await applyVehicleNoticeImportRow(tx, ctx({ update_existing: true }), {
      row_no: 5,
      action: 'UPDATE',
      entity_id: 'notice-1',
      external_id: 'NOTICE-1',
      normalized_json: { ...payload, title: 'Renamed', body: 'New text' },
    } as never);

    expect(updates[0].title).toBeUndefined();
    expect(updates[0].body).toBe('New text');
    expect(updates[0]).not.toHaveProperty('resolved_workshop_order_id');
  });

  it('never touches a notice that is no longer open', async () => {
    const { tx, ctx, updates } = setup({ notice: null });

    await expect(
      applyVehicleNoticeImportRow(tx, ctx({ update_existing: true }), {
        row_no: 3,
        action: 'UPDATE',
        entity_id: 'notice-1',
        external_id: 'NOTICE-1',
        normalized_json: payload,
      } as never),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    expect(updates).toHaveLength(0);
  });

  it('marks the row stale when the notice was resolved in between', async () => {
    const { tx, ctx } = setup({ count: 0 });

    await expect(
      applyVehicleNoticeImportRow(tx, ctx({ update_existing: true }), {
        row_no: 3,
        action: 'UPDATE',
        entity_id: 'notice-1',
        external_id: 'NOTICE-1',
        normalized_json: { ...payload, title: 'Changed title' },
      } as never),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
  });
});
