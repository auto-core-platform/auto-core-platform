import { describe, expect, it } from 'vitest';
import { ImportRowAction, type Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { ImportAuditWriter } from './import-audit.writer.js';
import { applyTyreSetImportRow } from './tyre-set-import.apply.js';

function makeTx(overrides: Record<string, unknown> = {}) {
  const createdSets: Array<Record<string, unknown>> = [];
  const createdEvents: Array<Record<string, unknown>> = [];
  const createdMappings: Array<Record<string, unknown>> = [];
  const updatedRows: Array<Record<string, unknown>> = [];
  const writtenAudits: Prisma.AuditLogUncheckedCreateInput[] = [];
  const steps: string[] = [];
  const rawQueries: Array<{ sql: string; values: unknown[] }> = [];

  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      steps.push('raw-query');
      rawQueries.push({ sql: strings.join('?'), values });
      return [];
    },
    customer: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; tenant_id: string };
      }) =>
        where.tenant_id === 'tenant-a' && where.id === 'cust-1'
          ? { id: 'cust-1' }
          : null,
    },
    vehicle: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; tenant_id: string };
      }) =>
        where.tenant_id === 'tenant-a' && where.id === 'veh-1'
          ? { id: 'veh-1', customer_id: 'cust-1' }
          : null,
    },
    site: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; tenant_id: string };
      }) => {
        steps.push('site-active-check');
        return where.tenant_id === 'tenant-a' && where.id === 'site-1'
          ? { id: 'site-1' }
          : null;
      },
    },
    storageLocation: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; tenant_id: string; site_id: string };
      }) =>
        where.tenant_id === 'tenant-a' &&
        where.site_id === 'site-1' &&
        where.id === 'loc-1'
          ? { id: 'loc-1' }
          : null,
    },
    tyreSetSequence: {
      upsert: async () => ({ current: 1 }),
    },
    tyreSet: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record = { id: 'tyre-set-1', ...data };
        createdSets.push(record);
        return record;
      },
    },
    tyreSetEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record = { id: 'event-1', ...data };
        createdEvents.push(record);
        return record;
      },
    },
    externalIdMapping: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdMappings.push(data);
        return data;
      },
    },
    importJobRow: {
      update: async (args: Record<string, unknown>) => {
        updatedRows.push(args);
        return {};
      },
    },
    auditLog: {
      create: async ({
        data,
      }: {
        data: Prisma.AuditLogUncheckedCreateInput;
      }) => {
        writtenAudits.push(data);
        return data;
      },
    },
    ...overrides,
  } as unknown as Prisma.TransactionClient;

  return {
    tx,
    createdSets,
    createdEvents,
    createdMappings,
    updatedRows,
    writtenAudits,
    steps,
    rawQueries,
  };
}

function makeCtx() {
  const tenantContext = {
    getAuthenticatedUser: () => ({
      email: 'synthetic@example.com',
      role: 'ADMIN',
    }),
  } as unknown as TenantContextService;

  return {
    tenantId: 'tenant-a',
    actorUserId: 'user-1',
    job: {
      id: 'job-1',
      source_system: 'synthetic-import',
      options_json: {},
    },
    audit: new ImportAuditWriter(tenantContext),
  };
}

const VALID_PAYLOAD = {
  external_id: 'TYRE-001',
  customer_id: 'cust-1',
  vehicle_id: 'veh-1',
  site_id: 'site-1',
  location_id: 'loc-1',
  bin_label: 'A1',
  label: 'Synthetic winter set',
  season: 'WINTER',
  tyre_count: 4,
  rim_type: 'ALLOY',
  brand: 'Synthetic Tyres',
  model: 'Snow Example',
  dimension: '205/55 R16',
  dot_codes: ['1024', '1124'],
  tread_depth_mm_json: { FL: 6.5, FR: 6.4, RL: 6.2, RR: 6.1 },
  positions_json: {
    FL: {
      brand: 'Synthetic Tyres',
      model: 'Snow Example',
      dimension: '205/55 R16',
      dot_code: '1024',
      tread_depth_mm: 6.5,
    },
  },
  condition_notes: 'TPMS sensors OK',
  status: 'IN_STORAGE',
  stored_since: '2026-04-10',
  last_change_on: '2026-04-10',
  planned_swap_on: '2026-11-15',
};

describe('applyTyreSetImportRow', () => {
  it('creates TyreSet, initial migrated TyreSetEvent with stored_since, and ExternalIdMapping', async () => {
    const { tx, createdSets, createdEvents, createdMappings, writtenAudits } =
      makeTx();

    await applyTyreSetImportRow(tx, makeCtx(), {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'TYRE-001',
      normalized_json: VALID_PAYLOAD,
    });

    expect(createdSets).toHaveLength(1);
    expect(createdSets[0]).toMatchObject({
      tenant_id: 'tenant-a',
      customer_id: 'cust-1',
      vehicle_id: 'veh-1',
      site_id: 'site-1',
      location_id: 'loc-1',
      bin_label: 'A1',
      label: 'Synthetic winter set',
      season: 'WINTER',
      tyre_count: 4,
      rim_type: 'ALLOY',
      brand: 'Synthetic Tyres',
      model: 'Snow Example',
      dimension: '205/55 R16',
      dot_codes: ['1024', '1124'],
      tread_depth_mm_json: { FL: 6.5, FR: 6.4, RL: 6.2, RR: 6.1 },
      condition_notes: 'TPMS sensors OK',
      status: 'IN_STORAGE',
      stored_since: new Date('2026-04-10T00:00:00.000Z'),
      last_change_on: new Date('2026-04-10T00:00:00.000Z'),
      planned_swap_on: new Date('2026-11-15T00:00:00.000Z'),
      positions_json: VALID_PAYLOAD.positions_json,
    });

    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toMatchObject({
      tenant_id: 'tenant-a',
      tyre_set_id: 'tyre-set-1',
      event_type: 'IMPORT_BASELINE',
      to_location_id: 'loc-1',
      note: 'migrated:IN_STORAGE',
    });
    expect(createdEvents[0].occurred_at).not.toEqual(
      new Date('2026-04-10T00:00:00.000Z'),
    );

    expect(createdMappings).toHaveLength(1);
    expect(createdMappings[0]).toMatchObject({
      tenant_id: 'tenant-a',
      entity_type: 'TYRE_SET',
      source_system: 'synthetic-import',
      external_id: 'TYRE-001',
      entity_id: 'tyre-set-1',
    });

    // The audit after-image keeps both source dates as import provenance.
    expect(writtenAudits).toHaveLength(1);
    expect(writtenAudits[0].after).toMatchObject({
      stored_since: '2026-04-10',
      last_change_on: '2026-04-10',
      importJobId: 'job-1',
    });
  });

  // Catches a set created on a site deactivated (or a bin deleted) between the active check and the insert.
  it('locks the site row before rechecking that the site is active', async () => {
    const { tx, steps, rawQueries } = makeTx();

    await applyTyreSetImportRow(tx, makeCtx(), {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'TYRE-001',
      normalized_json: VALID_PAYLOAD,
    });

    expect(steps.indexOf('raw-query')).toBeGreaterThanOrEqual(0);
    expect(steps.indexOf('raw-query')).toBeLessThan(
      steps.indexOf('site-active-check'),
    );
    expect(rawQueries[0].sql).toContain('FOR UPDATE');
    expect(rawQueries[0].values).toEqual(['tenant-a', 'site-1']);
  });

  it('writes nothing when action is SKIP (idempotent re-run)', async () => {
    const { tx, createdSets, createdEvents, createdMappings } = makeTx();

    await applyTyreSetImportRow(tx, makeCtx(), {
      row_no: 1,
      action: ImportRowAction.SKIP,
      entity_id: 'existing-id',
      external_id: 'TYRE-001',
      normalized_json: VALID_PAYLOAD,
    });

    expect(createdSets).toHaveLength(0);
    expect(createdEvents).toHaveLength(0);
    expect(createdMappings).toHaveLength(0);
  });

  it('rejects cross-tenant customer, vehicle, or storage location references', async () => {
    const { tx } = makeTx();
    const ctx = { ...makeCtx(), tenantId: 'tenant-b' };

    await expect(
      applyTyreSetImportRow(tx, ctx, {
        row_no: 1,
        action: ImportRowAction.CREATE,
        entity_id: null,
        external_id: 'TYRE-001',
        normalized_json: VALID_PAYLOAD,
      }),
    ).rejects.toThrow(ApplyRowStaleError);
  });
});
