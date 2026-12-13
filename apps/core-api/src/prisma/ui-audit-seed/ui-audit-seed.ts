import type { INestApplicationContext } from '@nestjs/common';
import {
  seedUiAuditAccountingExport,
  seedUiAuditAccountingProfile,
} from './ui-audit-accounting-export.js';
import { seedUiAuditAdminEmployee } from './ui-audit-admin-employee.js';
import { seedUiAuditAgent } from './ui-audit-agent.js';
import { seedUiAuditBank } from './ui-audit-bank.js';
import { seedUiAuditBooking } from './ui-audit-booking.js';
import { seedUiAuditBins } from './ui-audit-bins.js';
import { seedUiAuditCatalogCodes } from './ui-audit-catalog-codes.js';
import { loadUiAuditSeedContext, runAs } from './ui-audit-context.js';
import { seedUiAuditLegacyOpenItems } from './ui-audit-legacy-open-items.js';
import { seedUiAuditMasterData } from './ui-audit-master-data.js';
import { checkUiAuditMechanicQueue } from './ui-audit-mechanic.js';
import { seedUiAuditHr } from './ui-audit-hr.js';
import { seedUiAuditLabor } from './ui-audit-labor.js';
import {
  seedUiAuditLoaners,
  seedUiAuditTyreSets,
} from './ui-audit-loaner-tyre.js';
import { seedUiAuditPicking } from './ui-audit-picking.js';
import { seedUiAuditPurchasing } from './ui-audit-purchasing.js';
import { seedUiAuditRequisitionOrder } from './ui-audit-requisition.js';
import { seedUiAuditSales } from './ui-audit-sales.js';
import { seedUiAuditVehicles } from './ui-audit-vehicles.js';
import { seedUiAuditWorkshop } from './ui-audit-workshop.js';

/**
 * AUT-1232 UI audit demo seed: adds working data in typical states to `default-workshop`
 * on top of `prisma db seed`. Every step is idempotent (fixed `UIA-` keys), so a second
 * run adds nothing. See `apps/core-api/README.md` (UI audit seed) for when to run it.
 */
export async function runUiAuditSeed(
  app: INestApplicationContext,
  log: (line: string) => void = console.log,
): Promise<void> {
  const ctx = await loadUiAuditSeedContext(app, log);
  // Steps run as the seed admin at site MAIN; steps for GRZ switch the site themselves.
  await runAs(ctx, ctx.sites.main, async () => {
    // AUT-1312: before any invoice is issued, so frozen allocations come from the RZL profile.
    await seedUiAuditAccountingProfile(ctx);
    const master = await seedUiAuditMasterData(ctx);
    // Before the workshop step: the backdated KPI invoices take the lowest invoice numbers.
    await seedUiAuditLabor(ctx, master);
    const workshop = await seedUiAuditWorkshop(ctx, master);
    await seedUiAuditSales(ctx, master);
    await seedUiAuditPurchasing(ctx);
    await seedUiAuditBins(ctx);
    await seedUiAuditCatalogCodes(ctx);
    await seedUiAuditPicking(ctx, workshop.orderIds);
    await seedUiAuditRequisitionOrder(ctx, workshop.orderIds);
    await seedUiAuditBank(ctx, workshop.orderIds['UIA-WO-07']);
    await seedUiAuditLegacyOpenItems(ctx, master);
    await seedUiAuditLoaners(ctx, master, workshop.orderIds);
    await seedUiAuditTyreSets(ctx, master);
    await seedUiAuditHr(ctx, master);
    await seedUiAuditAdminEmployee(ctx);
    await seedUiAuditAgent(ctx, master, workshop.orderIds);
    await seedUiAuditVehicles(ctx, master);
    await seedUiAuditAccountingExport(ctx, master);
    await seedUiAuditBooking(ctx, master);
    await checkUiAuditMechanicQueue(ctx, master.mechanicEmployeeId);
  });
}
