import type { INestApplication } from '@nestjs/common';
import type { PurchaseOrderStatus } from '@prisma/client';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from '../tenant-test-utils.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
  type SeededScanner,
} from './scanner-fixtures.js';

export type AcceptingWorld = {
  tenant: TestTenantResult;
  siteId: string;
  warehouseId: string;
  /** Bin ids by code. */
  bins: Record<string, string>;
  scanner: SeededScanner;
  userId: string;
  tp: () => PrismaService;
  /** One SOAP call as the linked user in the mapped storage location. */
  call: (
    operation: string,
    fields: Record<string, string>,
  ) => Promise<Record<string, any>>;
};

let counter = 0;
export const uniqueSuffix = (): string => {
  counter += 1;
  return `${Date.now().toString(36)}${counter}`;
};

export const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** A tenant with a warehouse, two bins, an accepting integration, one mapped storage code and one linked user. */
export async function seedAcceptingWorld(
  app: INestApplication,
  prisma: PrismaService,
  label: string,
  options: {
    role?: 'SALES' | 'TECH';
    modules?: string[];
    /** Opt-in receiving bin `WE` (a system bin) on the mapping. */
    receivingBin?: boolean;
  } = {},
): Promise<AcceptingWorld> {
  const tenant = await createTestTenant(prisma, label);
  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
  const warehouse = await tp().storageLocation.create({
    data: {
      tenant_id: tenant.tenantId,
      site_id: siteId,
      code: 'WH-A',
      name: 'Warehouse A',
      type: 'warehouse',
    },
  });
  const bins: Record<string, string> = {};
  for (const code of ['R-12', 'R-13']) {
    bins[code] = (
      await tp().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code,
          name: code,
          type: 'bin',
          parent_id: warehouse.id,
        },
      })
    ).id;
  }
  const scanner = await seedScannerIntegration(prisma, tenant, {
    modules: options.modules ?? ['ARTICLE_ACCEPTING'],
    name: 'AS-2a',
  });
  if (options.receivingBin) {
    bins['WE'] = (
      await tp().storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code: 'WE',
          name: 'Wareneingang',
          type: 'bin',
          is_system: true,
          parent_id: warehouse.id,
        },
      })
    ).id;
  }
  await mapScannerStorage(prisma, tenant, scanner, {
    storageCode: 'PARTS',
    siteId,
    warehouseLocationId: warehouse.id,
    receivingBinId: bins['WE'],
  });
  const userId = await linkScannerUser(prisma, tenant, scanner, {
    role: options.role ?? 'SALES',
    siteId,
  });
  return {
    tenant,
    siteId,
    warehouseId: warehouse.id,
    bins,
    scanner,
    userId,
    tp,
    call: (operation, fields) =>
      callSoapOperation(app, scanner, operation, {
        UserId: userId,
        StorageLocation: 'PARTS',
        ...fields,
      }),
  };
}

/** An article, optionally with a default bin in the world's warehouse. */
export async function seedArticle(
  world: AcceptingWorld,
  options: { defaultBin?: string; supersededById?: string } = {},
) {
  const sku = `AS2A-${uniqueSuffix()}`;
  const item = await world.tp().catalogItem.create({
    data: {
      tenant_id: world.tenant.tenantId,
      sku,
      name: `Part ${sku}`,
      cost_price: 5,
      retail_price: 9,
      superseded_by_id: options.supersededById ?? null,
    },
  });
  if (options.defaultBin) {
    await world.tp().catalogItemDefaultLocation.create({
      data: {
        tenant_id: world.tenant.tenantId,
        site_id: world.siteId,
        warehouse_root_id: world.warehouseId,
        catalog_item_id: item.id,
        location_id: world.bins[options.defaultBin],
      },
    });
  }
  return { sku, id: item.id };
}

/** A purchase order with one line per entry, in the given site and status. */
export async function seedPurchaseOrder(
  world: AcceptingWorld,
  lines: Array<{
    itemId: string;
    quantity: number;
    received?: number;
    unitCost?: number;
  }>,
  options: {
    siteId?: string;
    status?: PurchaseOrderStatus;
    orderNumber?: string;
  } = {},
) {
  const tp = world.tp();
  const vendor = await tp.vendor.create({
    data: {
      tenant_id: world.tenant.tenantId,
      name: `Vendor ${uniqueSuffix()}`,
      email: `vendor-${uniqueSuffix()}@example.com`,
      account_number: `ACC-${uniqueSuffix()}`,
    },
  });
  const order = await tp.purchaseOrder.create({
    data: {
      tenant_id: world.tenant.tenantId,
      site_id: options.siteId ?? world.siteId,
      vendor_id: vendor.id,
      status: options.status ?? 'SENT',
      order_number: options.orderNumber ?? `PO-AS2A-${uniqueSuffix()}`,
    },
  });
  const items: string[] = [];
  for (const line of lines) {
    const item = await tp.purchaseOrderItem.create({
      data: {
        tenant_id: world.tenant.tenantId,
        purchase_order_id: order.id,
        catalog_item_id: line.itemId,
        quantity: line.quantity,
        quantity_received: line.received ?? 0,
        unit_cost: line.unitCost ?? 4.5,
      },
    });
    items.push(item.id);
  }
  return { id: order.id, number: order.order_number, itemIds: items };
}

/** A workshop order with a job tote and a requisition reservation on one purchase order line. */
export async function seedReservedLine(
  world: Pick<AcceptingWorld, 'tp' | 'tenant' | 'siteId'>,
  input: { partId: string; sku: string; orderItemId: string; quantity: number },
) {
  const tp = world.tp();
  const tenantId = world.tenant.tenantId;
  const tote = await tp.storageLocation.create({
    data: {
      tenant_id: tenantId,
      site_id: world.siteId,
      code: `TOTE-${uniqueSuffix()}`,
      name: 'Job tote',
      type: 'staging_tote',
    },
  });
  const vehicle = await tp.vehicle.create({
    data: { tenant_id: tenantId, make: 'Toyota', model: 'Corolla', year: 2020 },
  });
  const workshopNumber = `WO-AS2-${uniqueSuffix()}`;
  const workshopOrder = await tp.workshopOrder.create({
    data: {
      tenant_id: tenantId,
      order_number: workshopNumber,
      site_id: world.siteId,
      vehicle_id: vehicle.id,
      staging_location_id: tote.id,
      status: 'IN_PROGRESS',
      odometer: 1000,
      fuel_level: 50,
    },
  });
  const task = await tp.workshopTask.create({
    data: {
      tenant_id: tenantId,
      workshop_order_id: workshopOrder.id,
      title: 'Brakes',
    },
  });
  const taskLine = await tp.workshopTaskLineItem.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: task.id,
      type: 'PART',
      part_execution_status: 'PENDING_PICK',
      item_no: input.sku,
      description: 'Brake pad',
      quantity: input.quantity,
      unit_price: 20,
      catalog_item_id: input.partId,
    },
  });
  const reservation = await tp.partsReservation.create({
    data: {
      tenant_id: tenantId,
      workshop_task_line_item_id: taskLine.id,
      quantity: input.quantity,
      kind: 'REQUISITION',
      status: 'ORDERED',
      purchase_order_item_id: input.orderItemId,
    },
  });
  return { tote, reservation, workshopNumber };
}
