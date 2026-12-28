import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AppointmentSearchProvider } from './providers/appointment-search.provider.js';
import { BookingRequestSearchProvider } from './providers/booking-request-search.provider.js';
import { CreditNoteSearchProvider } from './providers/credit-note-search.provider.js';
import { CustomerSearchProvider } from './providers/customer-search.provider.js';
import { EmployeeSearchProvider } from './providers/employee-search.provider.js';
import { EstimateSearchProvider } from './providers/estimate-search.provider.js';
import { InvoiceSearchProvider } from './providers/invoice-search.provider.js';
import { LaborOperationSearchProvider } from './providers/labor-operation-search.provider.js';
import { LegalEntitySearchProvider } from './providers/legal-entity-search.provider.js';
import { MechanicTaskSearchProvider } from './providers/mechanic-task-search.provider.js';
import { LegacyOpenItemSearchProvider } from '../legacy-document/legacy-open-item-search.provider.js';
import { PartSearchProvider } from './providers/part-search.provider.js';
import { PurchaseInvoiceSearchProvider } from './providers/purchase-invoice-search.provider.js';
import { PurchaseOrderSearchProvider } from './providers/purchase-order-search.provider.js';
import { SalesOrderSearchProvider } from './providers/sales-order-search.provider.js';
import { SiteSearchProvider } from './providers/site-search.provider.js';
import { StockVehicleSearchProvider } from './providers/stock-vehicle-search.provider.js';
import { InventoryCountSearchProvider } from './providers/inventory-count-search.provider.js';
import { StockTransferSearchProvider } from './providers/stock-transfer-search.provider.js';
import { TyreSetSearchProvider } from './providers/tyre-set-search.provider.js';
import { UserSearchProvider } from './providers/user-search.provider.js';
import { VehicleNoticeSearchProvider } from './providers/vehicle-notice-search.provider.js';
import { VehicleSaleSearchProvider } from './providers/vehicle-sale-search.provider.js';
import { VehicleSearchProvider } from './providers/vehicle-search.provider.js';
import { VendorSearchProvider } from './providers/vendor-search.provider.js';
import { WorkshopOrderSearchProvider } from './providers/workshop-order-search.provider.js';
import type { SearchProvider } from './search.types.js';

/** Registry order is the group order of the response. */
export function createSearchProviders(
  prisma: PrismaService,
  permissions?: PermissionResolver,
  tenantContext?: TenantContextService,
): SearchProvider[] {
  return [
    new CustomerSearchProvider(prisma),
    new VehicleSearchProvider(prisma),
    new StockVehicleSearchProvider(prisma),
    new TyreSetSearchProvider(prisma),
    new WorkshopOrderSearchProvider(prisma),
    new MechanicTaskSearchProvider(prisma),
    new AppointmentSearchProvider(prisma),
    new BookingRequestSearchProvider(prisma),
    new EstimateSearchProvider(prisma),
    new SalesOrderSearchProvider(prisma),
    new VehicleSaleSearchProvider(prisma),
    new InvoiceSearchProvider(prisma),
    new CreditNoteSearchProvider(prisma),
    new LegacyOpenItemSearchProvider(prisma),
    new PartSearchProvider(prisma),
    new LaborOperationSearchProvider(prisma),
    new VendorSearchProvider(prisma, permissions, tenantContext),
    new PurchaseOrderSearchProvider(prisma),
    new PurchaseInvoiceSearchProvider(prisma),
    new StockTransferSearchProvider(prisma),
    new InventoryCountSearchProvider(prisma),
    new VehicleNoticeSearchProvider(prisma),
    new EmployeeSearchProvider(prisma),
    new UserSearchProvider(prisma),
    new LegalEntitySearchProvider(prisma),
    new SiteSearchProvider(prisma),
  ];
}
