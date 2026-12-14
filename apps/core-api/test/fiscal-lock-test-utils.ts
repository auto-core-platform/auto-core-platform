type LockWriter = {
  financeSettings: {
    updateMany(args: {
      where: { tenant_id: string };
      data: { lock_date: Date | null };
    }): Promise<unknown>;
  };
  legalEntityFinanceSettings: {
    updateMany(args: {
      where: { tenant_id: string };
      data: { lock_date: Date | null };
    }): Promise<unknown>;
  };
};

/**
 * Seeds a fiscal lock date directly (the API only accepts past dates, AUT-1639). Since AUT-1651 the lock is
 * kept per legal entity, so every entity of the tenant gets it; the tenant-wide row mirrors the primary one.
 */
export async function seedTenantLockDate(
  db: LockWriter,
  tenantId: string,
  lockDate: Date | null,
): Promise<void> {
  const args = {
    where: { tenant_id: tenantId },
    data: { lock_date: lockDate },
  };
  await db.financeSettings.updateMany(args);
  await db.legalEntityFinanceSettings.updateMany(args);
}
