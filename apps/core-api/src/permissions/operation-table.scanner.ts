import { BACK_OFFICE, BACK_OFFICE_TECH, op } from './operation-helpers.js';
import type { ProtectedOperation } from './operation-types.js';

/** autoscan modules an integration can enable (ADR-0044 section 2). A module that is not enabled is refused. */
export const SCANNER_MODULES = [
  'ARTICLE_STORAGE_INFO',
  'ARTICLE_ACCEPTING',
  'ARTICLE_STORING',
  'INVENTORY',
  'DEPOT_ORDER',
  'CUSTOMER_ORDER',
] as const;

export type ScannerModule = (typeof SCANNER_MODULES)[number];

export type ScannerOperationEntry = {
  module: ScannerModule;
  /** Reads may run without a linked user when the integration enables `anonymous_reads`. */
  access: 'read' | 'write';
  /** The web operation the scanner call stands for: its permissions are checked for the linked user. */
  operation: ProtectedOperation;
};

const entry = (
  module: ScannerModule,
  access: ScannerOperationEntry['access'],
  operation: ProtectedOperation,
): ScannerOperationEntry => ({ module, access, operation });

const read = (module: ScannerModule, permission: Parameters<typeof op>[0]) =>
  entry(module, 'read', op(permission, BACK_OFFICE, 'site'));
const write = (
  module: ScannerModule,
  permission: Parameters<typeof op>[0],
  legacy = BACK_OFFICE,
) => entry(module, 'write', op(permission, legacy, 'site'));

/**
 * Customer order writes: the permission depends on the order's type (workshop or sales), which only the body
 * tells, so any of the two passes here and the handler checks the one of the order it found.
 */
const customerOrderWrite = () =>
  entry('CUSTOMER_ORDER', 'write', {
    ...op(['workshop.parts.pick', 'sales.order.update'], BACK_OFFICE, 'site'),
    selectedByInput: true,
  });

/**
 * Scanner operations and the permission of the web operation each stands for (ADR-0044 section 2, table
 * "Scanner operations to permission"). It is not an HTTP route table: the SOAP endpoint is one route and the
 * operation comes from the body. The roles granted here count towards the role-permission mapping.
 */
export const SCANNER_OPERATION_TABLE = {
  GetArticles: read('ARTICLE_STORAGE_INFO', 'stock.read'),
  GetStorageInfo: read('ARTICLE_STORAGE_INFO', 'stock.read'),
  TransferArticle: write('ARTICLE_STORAGE_INFO', 'stock.move'),
  UpdateStorageForArticle: write('ARTICLE_STORAGE_INFO', 'stock.move'),
  RemoveStorageAssignmentFromArticle: write(
    'ARTICLE_STORAGE_INFO',
    'stock.move',
  ),
  RemoveArticleFromStorage: write('ARTICLE_STORAGE_INFO', 'stock.move'),
  GetArticleAcceptingContainers: read(
    'ARTICLE_ACCEPTING',
    'purchase.order.read',
  ),
  GetArticleAcceptingContainerSummaries: read(
    'ARTICLE_ACCEPTING',
    'purchase.order.read',
  ),
  InitArticleAcceptingContainer: write(
    'ARTICLE_ACCEPTING',
    'purchase.order.receive',
  ),
  UpdateAcceptedArticleQuantity: write(
    'ARTICLE_ACCEPTING',
    'purchase.order.receive',
  ),
  UpdateAcceptedArticleQuantityForLineItem: write(
    'ARTICLE_ACCEPTING',
    'purchase.order.receive',
  ),
  FinishArticleAcceptingContainer: write(
    'ARTICLE_ACCEPTING',
    'purchase.order.receive',
  ),
  GetArticleStoringContainers: read('ARTICLE_STORING', 'purchase.order.read'),
  GetArticleStoringContainerSummaries: read(
    'ARTICLE_STORING',
    'purchase.order.read',
  ),
  PutArticleIntoStorageForLineItem: write('ARTICLE_STORING', 'stock.move'),
  PutArticlesIntoStorages: write('ARTICLE_STORING', 'stock.move'),
  GetInventoryAcquisition: read('INVENTORY', 'stock.count'),
  GetInventoryAcquisitionSummaries: read('INVENTORY', 'stock.count'),
  InitInventoryAcquisition: write('INVENTORY', 'stock.count'),
  AddInventoryAcquisitionLineItem: write('INVENTORY', 'stock.count'),
  UpdateInventoryAcquisitionLineItem: write('INVENTORY', 'stock.count'),
  FinishInventoryAcquisition: write('INVENTORY', 'stock.count'),
  GetDepotOrders: read('DEPOT_ORDER', 'tyre.set.read'),
  GetDepotOrderStorageInfo: read('DEPOT_ORDER', 'tyre.set.read'),
  GetPickingListSummaries: read('DEPOT_ORDER', 'tyre.set.read'),
  GetPickingLists: read('DEPOT_ORDER', 'tyre.set.read'),
  InitPickingList: read('DEPOT_ORDER', 'tyre.set.read'),
  PickLineItem: write('DEPOT_ORDER', 'tyre.set.check_out'),
  FinishPickingList: write('DEPOT_ORDER', 'tyre.set.read'),
  AssignStorageToDepotOrder: entry('DEPOT_ORDER', 'write', {
    ...op(['tyre.set.check_in', 'tyre.set.move'], BACK_OFFICE, 'site'),
    selectedByInput: true,
  }),
  RemoveDepotOrderFromStorage: write('DEPOT_ORDER', 'tyre.set.check_out'),
  RecordTireConditionsForDepotOrder: write(
    'DEPOT_ORDER',
    ['tyre.set.inspect', 'tyre.measurement.create'],
    BACK_OFFICE_TECH,
  ),
  RecordWheelSetSpecificationForDepotOrder: write(
    'DEPOT_ORDER',
    'tyre.set.update',
  ),
  GetCustomerOrderSummaries: entry('CUSTOMER_ORDER', 'read', {
    ...op(['workshop.order.read', 'sales.order.read'], BACK_OFFICE, 'site'),
    selectedByInput: true,
  }),
  GetCustomerOrder: entry('CUSTOMER_ORDER', 'read', {
    ...op(['workshop.order.read', 'sales.order.read'], BACK_OFFICE, 'site'),
    selectedByInput: true,
  }),
  InitCustomerOrder: customerOrderWrite(),
  UpdateCustomerOrderLineItem: customerOrderWrite(),
  DeliverAllCustomerOrderLineItems: customerOrderWrite(),
  FinishCustomerOrder: customerOrderWrite(),
  AddCustomerOrderArticleLineItem: customerOrderWrite(),
} as const satisfies Record<string, ScannerOperationEntry>;

export type ScannerOperation = keyof typeof SCANNER_OPERATION_TABLE;
