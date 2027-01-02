import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const schema = readFileSync(
  join(process.cwd(), 'prisma', 'schema.prisma'),
  'utf8',
);

/**
 * AUT-820: relations between two tenant-scoped models must use a composite
 * (tenant_id, x_id) FK. Entries below are still single-column and are being
 * converted batch by batch; the list may only shrink.
 */
const PENDING_SINGLE_COLUMN_FKS: readonly string[] = [
  'CatalogItem.brand->Brand',
  'CatalogItem.revenue_group->RevenueGroup',
  'CatalogItem.superseded_by->CatalogItem',
  'CatalogOemConcernMake.brand->Brand',
  'CatalogPriceHistory.catalog_item->CatalogItem',
  'CatalogProviderSettings.defaultLaborCategory->LaborCategory',
  'CreditNoteItem.credit_note->CreditNote',
  'InventoryStock.catalog_item->CatalogItem',
  'InventoryTransaction.item->CatalogItem',
  'InventoryTransaction.parts_reservation->PartsReservation',
  'InventoryTransaction.reversal_of->InventoryTransaction',
  'Invoice.customer->Customer',
  'Invoice.vehicle->Vehicle',
  'InvoiceItem.catalog_item->CatalogItem',
  'InvoiceItem.invoice->Invoice',
  'InvoiceItem.workshop_task_line_item->WorkshopTaskLineItem',
  'LaborCategory.parent->LaborCategory',
  'LaborOperation.category->LaborCategory',
  'LaborOperation.makeBrand->Brand',
  'MarginRule.brand->Brand',
  'MarginRule.revenue_group->RevenueGroup',
  'PartsRequisition.vehicle_make_brand->Brand',
  'PartsRequisitionLine.requisition->PartsRequisition',
  'PartsReservation.location->StorageLocation',
  'PartsReservation.workshop_task_line_item->WorkshopTaskLineItem',
  'PurchaseInvoice.vendor->Vendor',
  'PurchaseInvoiceLine.purchase_invoice->PurchaseInvoice',
  'PurchaseInvoiceLine.purchase_order_item->PurchaseOrderItem',
  'PurchaseOrder.vendor->Vendor',
  'PurchaseOrderItem.catalog_item->CatalogItem',
  'PurchaseOrderItem.purchase_order->PurchaseOrder',
  'RegistrationDocumentIntake.appliedCustomer->Customer',
  'RegistrationDocumentIntake.appliedVehicle->Vehicle',
  'RegistrationDocumentIntake.appliedWorkshopOrder->WorkshopOrder',
  'SalesOrder.customer->Customer',
  'SalesOrder.vehicle->Vehicle',
  'SalesOrderItem.catalog_item->CatalogItem',
  'SalesOrderItem.sales_order->SalesOrder',
  'StockTransferLine.catalog_item->CatalogItem',
  'TyreSet.customer->Customer',
  'TyreSet.vehicle->Vehicle',
  'TyreSetEvent.employee->Employee',
  'TyreSetEvent.from_location->StorageLocation',
  'TyreSetEvent.to_location->StorageLocation',
  'VehicleInspectionRecord.vehicle->Vehicle',
  'VehicleMakeAlias.brand->Brand',
  'VehicleValuationSnapshot.vehicle->Vehicle',
  'VendorArticle.catalog_item->CatalogItem',
  'VendorArticle.vendor->Vendor',
  'WarrantyClaimLine.workshop_task_line_item->WorkshopTaskLineItem',
  'WorkshopOrder.bay->Bay',
  'WorkshopOrder.customer->Customer',
  'WorkshopOrder.mechanic->Employee',
  'WorkshopOrder.stagingLocation->StorageLocation',
  'WorkshopOrder.vehicle->Vehicle',
  'WorkshopTaskLineItem.catalog_item->CatalogItem',
  'WorkshopTaskLineItem.labor_category->LaborCategory',
  'WorkshopTaskLineItem.labor_operation->LaborOperation',
];

function findSingleColumnTenantFks(source: string): string[] {
  const models = new Map<string, string>();
  for (const match of source.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    models.set(match[1], match[2]);
  }
  const scoped = new Set(
    [...models]
      .filter(([, body]) => /^\s*tenant_id\s/m.test(body))
      .map(([name]) => name),
  );
  const found: string[] = [];
  for (const [model, body] of models) {
    if (!scoped.has(model)) continue;
    for (const line of body.split('\n')) {
      const rel = line.match(/^\s*(\w+)\s+(\w+)\??\s+@relation\(([^)]*)\)/);
      if (!rel) continue;
      const field = rel[1];
      const target = rel[2];
      const args = rel[3];
      const fields = args.match(/fields:\s*\[([^\]]*)\]/);
      if (!fields || !scoped.has(target)) continue;
      const columns = fields[1].split(',').map((c) => c.trim());
      if (!columns.includes('tenant_id')) {
        found.push(`${model}.${field}->${target}`);
      }
    }
  }
  return found.sort();
}

describe('tenant-scoped relations use composite (tenant_id, …) FKs (AUT-820)', () => {
  const found = findSingleColumnTenantFks(schema);

  it('adds no new single-column FK between tenant-scoped models', () => {
    const added = found.filter(
      (rel) => !PENDING_SINGLE_COLUMN_FKS.includes(rel),
    );
    expect(added).toEqual([]);
  });

  it('drops converted relations from the pending list', () => {
    const stale = PENDING_SINGLE_COLUMN_FKS.filter(
      (rel) => !found.includes(rel),
    );
    expect(stale).toEqual([]);
  });
});
