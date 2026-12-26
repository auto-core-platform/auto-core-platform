import type { Prisma } from '@prisma/client';

/** Counts of records re-pointed from the merged brand to the target brand. */
export interface BrandMergeMoved {
  catalogItems: number;
  vendors: number;
  marginRules: number;
  laborOperations: number;
  laborPackages: number;
  vehicles: number;
  makeAliases: number;
  partsRequisitions: number;
}

/**
 * Re-points every record that references `sourceId` to `targetId` (AUT-2150).
 * All queries are tenant-scoped. Rows that would break a uniqueness rule on the
 * target (OEM concern make, cost bearer payer) are dropped from the source:
 * the target already carries that rule.
 */
export async function moveBrandReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sourceId: number,
  targetId: number,
): Promise<BrandMergeMoved> {
  const brandRef = (field: string) => ({
    where: { tenant_id: tenantId, [field]: sourceId },
    data: { [field]: targetId },
  });

  const vendors = await tx.vendor.findMany({
    where: { tenant_id: tenantId, supportedBrands: { some: { id: sourceId } } },
    select: { id: true },
  });
  for (const vendor of vendors) {
    await tx.vendor.update({
      where: { id: vendor.id },
      data: {
        supportedBrands: {
          connect: { id: targetId },
          disconnect: { id: sourceId },
        },
      },
    });
  }

  const moved: BrandMergeMoved = {
    catalogItems: (await tx.catalogItem.updateMany(brandRef('brand_id'))).count,
    vendors: vendors.length,
    marginRules: (await tx.marginRule.updateMany(brandRef('brand_id'))).count,
    laborOperations: (
      await tx.laborOperation.updateMany(brandRef('make_brand_id'))
    ).count,
    laborPackages: (await tx.laborPackage.updateMany(brandRef('make_brand_id')))
      .count,
    vehicles: (await tx.vehicle.updateMany(brandRef('make_brand_id'))).count,
    makeAliases: (await tx.vehicleMakeAlias.updateMany(brandRef('brand_id')))
      .count,
    partsRequisitions: (
      await tx.partsRequisition.updateMany(brandRef('vehicle_make_brand_id'))
    ).count,
  };

  await tx.vehicleOrder.updateMany(brandRef('make_brand_id'));
  await moveOemConcernMake(tx, tenantId, sourceId, targetId);
  await moveCostBearerPayers(tx, tenantId, sourceId, targetId);
  return moved;
}

async function moveOemConcernMake(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sourceId: number,
  targetId: number,
): Promise<void> {
  const targetHasConcern = await tx.catalogOemConcernMake.count({
    where: { tenant_id: tenantId, brand_id: targetId },
  });
  if (targetHasConcern > 0) {
    await tx.catalogOemConcernMake.deleteMany({
      where: { tenant_id: tenantId, brand_id: sourceId },
    });
    return;
  }
  await tx.catalogOemConcernMake.updateMany({
    where: { tenant_id: tenantId, brand_id: sourceId },
    data: { brand_id: targetId },
  });
}

async function moveCostBearerPayers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sourceId: number,
  targetId: number,
): Promise<void> {
  const targetPayers = await tx.costBearerPayer.findMany({
    where: { tenant_id: tenantId, brand_id: targetId },
    select: { cost_bearer: true, legal_entity_id: true },
  });
  // A payer of the source brand loses against the target's for the same bearer and company.
  if (targetPayers.length > 0) {
    await tx.costBearerPayer.deleteMany({
      where: {
        tenant_id: tenantId,
        brand_id: sourceId,
        OR: targetPayers.map(({ cost_bearer, legal_entity_id }) => ({
          cost_bearer,
          legal_entity_id,
        })),
      },
    });
  }
  await tx.costBearerPayer.updateMany({
    where: { tenant_id: tenantId, brand_id: sourceId },
    data: { brand_id: targetId },
  });
}
