import type { PrismaService } from '../prisma/prisma.service.js';

type EntityClient = Pick<
  PrismaService,
  'legalEntity' | 'legalEntityFinanceSettings'
>;

type AuditRow = {
  entity_type: string;
  entity_id: string;
  entity_label: string | null;
  changed_fields: unknown;
  before: unknown;
  after: unknown;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const isLockDateChange = (row: AuditRow): boolean =>
  row.entity_type === 'FinanceSettings' &&
  Array.isArray(row.changed_fields) &&
  (row.changed_fields.includes('lock_date') ||
    row.changed_fields.includes('closing_date'));

const belongsToLegalEntity = (row: AuditRow): boolean =>
  !row.entity_label &&
  (row.entity_type === 'LegalEntityAccountingProfile' || isLockDateChange(row));

/**
 * AUT-3498: names the legal entity on accounting-profile and lock-date rows, per row because the tenant-wide
 * finance settings row also logs settings that belong to no legal entity. A lock date on that row is the one of the
 * primary (oldest) entity. Tenant-scoped, read-time only: the log is append-only.
 */
export async function withLegalEntityLabels<T extends AuditRow>(
  prisma: EntityClient,
  tenantId: string,
  rows: T[],
): Promise<T[]> {
  if (!rows.some(belongsToLegalEntity)) return rows;
  const [entities, settings] = await Promise.all([
    prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    }),
    prisma.legalEntityFinanceSettings.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, legal_entity_id: true },
    }),
  ]);
  const names = new Map(entities.map((entity) => [entity.id, entity.name]));
  const bySettingsId = new Map(
    settings.map((row) => [row.id, row.legal_entity_id]),
  );

  const nameFor = (row: T): string | null => {
    const snapshot = { ...asRecord(row.before), ...asRecord(row.after) };
    const entityId =
      text(snapshot.legal_entity_id) ??
      bySettingsId.get(row.entity_id) ??
      (row.entity_type === 'FinanceSettings' ? entities[0]?.id : undefined);
    return (
      text(snapshot.legal_entity_name) ??
      (entityId ? (names.get(entityId) ?? null) : null)
    );
  };

  return rows.map((row) =>
    belongsToLegalEntity(row) ? { ...row, entity_label: nameFor(row) } : row,
  );
}
