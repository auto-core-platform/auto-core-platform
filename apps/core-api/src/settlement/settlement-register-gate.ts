/**
 * AUT-4498: what the site's registers say about a cash or card payment on ACP's Austrian register.
 */
import { UnprocessableEntityException } from '@nestjs/common';
import {
  CashRegisterState,
  FiscalRegisterEnv,
  LegalEntityCountry,
  RksvMode,
  type Prisma,
} from '@prisma/client';

export type RegisterBlocker = 'ACP_REGISTER_NOT_READY' | 'ACP_TEST_REGISTER';

const REFUSALS: Record<RegisterBlocker, { code: string; message: string }> = {
  ACP_REGISTER_NOT_READY: {
    code: 'CASH_REGISTER_NOT_READY',
    message:
      'The start receipt of the cash register has not passed the FinanzOnline check.',
  },
  ACP_TEST_REGISTER: {
    code: 'FISCAL_REGISTER_NOT_LIVE',
    message: 'A test register takes no payment in a production company.',
  },
};

export type GateDb = Pick<
  Prisma.TransactionClient,
  'cashRegister' | 'fiscalRegister' | 'tenant'
>;

/** Test registers work outside production, and in tenants marked as test tenants. */
export async function testRegistersAllowed(db: GateDb, tenantId: string) {
  if (process.env.NODE_ENV !== 'production') return true;
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { is_test_tenant: true },
  });
  return tenant?.is_test_tenant === true;
}

async function usesTestRegister(
  db: GateDb,
  where: { tenant_id: string; site_id: string },
  usable: { env: FiscalRegisterEnv }[],
) {
  // A payment signs with the bound register, whatever the site's cash registers say.
  const bound = await db.fiscalRegister.findFirst({
    where,
    select: { env: true },
  });
  if (bound) return bound.env === FiscalRegisterEnv.TEST;
  return (
    usable.length > 0 &&
    usable.every((row) => row.env === FiscalRegisterEnv.TEST)
  );
}

export async function registerBlocker(
  db: GateDb,
  params: { tenantId: string; siteId: string; mode: RksvMode },
): Promise<RegisterBlocker | null> {
  if (params.mode !== RksvMode.REQUIRED_ACP_RKSV) return null;
  const where = { tenant_id: params.tenantId, site_id: params.siteId };
  const registers = await db.cashRegister.findMany({
    where: {
      ...where,
      country: LegalEntityCountry.AT,
      state: { not: CashRegisterState.DECOMMISSIONED },
    },
    select: { state: true, env: true },
  });
  // A register in OUTAGE takes money too: the receipt is signed later (AUT-4499).
  const usable = registers.filter(
    (row) =>
      row.state === CashRegisterState.ACTIVE ||
      row.state === CashRegisterState.OUTAGE,
  );
  if (registers.length && !usable.length) return 'ACP_REGISTER_NOT_READY';
  if (await testRegistersAllowed(db, params.tenantId)) return null;
  return (await usesTestRegister(db, where, usable))
    ? 'ACP_TEST_REGISTER'
    : null;
}

/**
 * AUT-4489, AUT-4499: whether cash and card go through ACP's cash register screen. Germany: always
 * in the TSE mode. Austria: once the site has a register; before that the older path stays.
 */
export async function usesCashRegister(
  db: Pick<Prisma.TransactionClient, 'cashRegister'>,
  params: { tenantId: string; siteId: string; mode: RksvMode },
): Promise<boolean> {
  if (params.mode === RksvMode.REQUIRED_ACP_TSE) return true;
  if (params.mode !== RksvMode.REQUIRED_ACP_RKSV) return false;
  const registers = await db.cashRegister.findMany({
    where: {
      tenant_id: params.tenantId,
      site_id: params.siteId,
      country: LegalEntityCountry.AT,
    },
    select: { id: true },
    take: 1,
  });
  return registers.length > 0;
}

export async function assertRegisterTakesPayments(
  db: GateDb,
  params: { tenantId: string; siteId: string; mode: RksvMode },
): Promise<void> {
  const blocker = await registerBlocker(db, params);
  if (blocker) throw new UnprocessableEntityException(REFUSALS[blocker]);
}
