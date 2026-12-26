import {
  ADMINS,
  BACK_OFFICE,
  BACK_OFFICE_ACCOUNTING,
  BACK_OFFICE_DEMO,
  op,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

const ITEM_CREATORS = [...ADMINS, 'DEMO'] as const;

export const INVENTORY_OPERATIONS: OperationTable = {
  'LocationController.getTree': op(
    'stock.location.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.getBins': op(
    'stock.location.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.getChildren': op(
    'stock.location.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.findAll': op(
    'stock.location.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.create': op(
    'stock.location.manage',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.update': op(
    'stock.location.manage',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'LocationController.remove': op(
    'stock.location.manage',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'InventoryController.checkAvailability': op(
    'stock.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'InventoryController.getHistory': op(
    'stock.history.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'InventoryController.getStockByLocation': op(
    'stock.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'InventoryController.getStockAtOtherSites': op(
    'stock.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'InventoryController.stockAtSite': op('stock.read', BACK_OFFICE_DEMO, 'site'),
  'InventoryController.findOne': op('stock.read', BACK_OFFICE_DEMO, 'site'),
  'InventoryController.receiveStock': op('stock.receive', ADMINS, 'site', [
    'fiscal_lock',
  ]),
  'InventoryController.moveStock': op('stock.move', BACK_OFFICE, 'site'),
  'InventoryController.clearDefaultLocation': op(
    'stock.move',
    BACK_OFFICE,
    'site',
  ),
  'InventoryController.getAdjustmentValuation': op(
    'stock.adjust',
    ADMINS,
    'site',
  ),
  'InventoryController.adjustStock': {
    ...op(['stock.adjust', 'stock.adjust.override_value'], ADMINS, 'site', [
      'fiscal_lock',
    ]),
    selectedByInput: true,
  },
  'InventoryController.reverseTransaction': op('stock.adjust', ADMINS, 'site', [
    'fiscal_lock',
  ]),
  // AUT-1050: books Gegenbuchung + valued ADJUSTMENT pairs dated now; QA only until production is approved.
  'InventoryRevaluationController.revalueUnvaluedAdjustments': op(
    'stock.adjust',
    ADMINS,
    'site',
    ['fiscal_lock'],
  ),
  'InventoryController.updateItem': op('stock.item.update', ADMINS, 'site'),
  'InventoryPriceOperationsController.list': op(
    'stock.item.update',
    ADMINS,
    'site',
  ),
  'InventoryPriceOperationsController.getOne': op(
    'stock.item.update',
    ADMINS,
    'site',
  ),
  'InventoryPriceOperationsController.fence': op(
    'stock.item.update',
    ADMINS,
    'site',
  ),
  'InventoryController.findAll': op('stock.read', BACK_OFFICE_DEMO, 'site'),
  'InventoryController.cappedCount': op('stock.read', BACK_OFFICE_DEMO, 'site'),
  // AUT-1474: SALES neither creates nor edits items (price and master data stay with OWNER/ADMIN).
  'InventoryController.lookupSku': op(
    'stock.item.create',
    ITEM_CREATORS,
    'site',
  ),
  'InventoryController.createItem': op(
    'stock.item.create',
    ITEM_CREATORS,
    'site',
  ),
  'PartsRequisitionController.createReservation': op(
    'parts.reservation.create',
    BACK_OFFICE_DEMO,
    'site',
    ['business_state'],
  ),
  'PartsRequisitionController.consumeReservation': op(
    'parts.reservation.consume',
    BACK_OFFICE_DEMO,
    'site',
    ['business_state'],
  ),
  'PartsRequisitionController.releaseReservation': op(
    'parts.reservation.release',
    BACK_OFFICE_DEMO,
    'site',
    ['business_state'],
  ),
  'PartsRequisitionController.getShortages': op(
    'parts.requisition.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PartsRequisitionController.createRequisitionSheet': op(
    'parts.requisition.create',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PartsRequisitionController.orderShortages': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PartsRequisitionController.createPurchaseOrder': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  // AUT-4593: parts on order whose job or customer order is cancelled.
  'PartCancellationController.list': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.onOrder': op(
    'parts.requisition.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PartCancellationController.wish': op(
    'parts.reservation.release',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PartCancellationController.preview': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.request': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PartCancellationController.decide': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PartCancellationController.answer': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PartCancellationController.close': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'CatalogController.search': op('catalog.read', BACK_OFFICE_DEMO, 'tenant'),
  'CatalogController.externalSearch': op(
    'catalog.external.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'CatalogController.externalAssemblyGroups': op(
    'catalog.external.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'LaborController.search': op('labor.read', BACK_OFFICE_DEMO, 'tenant'),
  'LaborController.listOperations': op(
    'labor.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'LaborController.getOperation': op('labor.read', BACK_OFFICE_DEMO, 'tenant'),
  'LaborController.getResolvedOperation': op(
    'labor.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'LaborController.createOperation': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.bulkUpdateRate': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.updateOperation': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.removeOperation': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborPackageController.list': op('labor.read', BACK_OFFICE_DEMO, 'tenant'),
  'LaborPackageController.applicable': op(
    'labor.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'LaborPackageController.get': op('labor.read', BACK_OFFICE_DEMO, 'tenant'),
  'LaborPackageController.create': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborPackageController.update': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborPackageController.addVersion': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborPackageController.updateVersion': op(
    'labor.operation.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.getCategories': op('labor.read', BACK_OFFICE_DEMO, 'tenant'),
  'LaborController.createCategory': op(
    'labor.category.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.updateCategory': op(
    'labor.category.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.removeCategory': op(
    'labor.category.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'LaborController.listPriceGroups': op(
    'labor.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'LaborController.createPriceGroup': op(
    'labor.price_group.manage',
    ADMINS,
    'tenant',
  ),
  'LaborController.priceGroupRateImpact': op(
    'labor.price_group.manage',
    ADMINS,
    'tenant',
  ),
  'LaborController.updatePriceGroup': op(
    'labor.price_group.manage',
    ADMINS,
    'tenant',
  ),
  'StockTransferController.list': op(
    'stock.transfer.read',
    BACK_OFFICE_DEMO,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.openSteps': op(
    'stock.transfer.read',
    BACK_OFFICE_DEMO,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.detail': op(
    'stock.transfer.read',
    BACK_OFFICE_DEMO,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.document': op(
    'stock.transfer.read',
    BACK_OFFICE_DEMO,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.history': op(
    'stock.transfer.read',
    BACK_OFFICE_DEMO,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.create': op(
    'stock.transfer.create',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.approve': op(
    'stock.transfer.approve',
    ADMINS,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.reject': op(
    'stock.transfer.reject',
    ADMINS,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.cancel': op(
    'stock.transfer.cancel',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.ship': op(
    'stock.transfer.ship',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.receive': op(
    'stock.transfer.receive',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.returnTransfer': op(
    'stock.transfer.return',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.acceptReturn': op(
    'stock.transfer.receive',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.found': op(
    'stock.transfer.return',
    BACK_OFFICE,
    'site',
    ['site_membership'],
  ),
  'StockTransferController.writeOff': op('stock.adjust', ADMINS, 'site', [
    'site_membership',
    'fiscal_lock',
  ]),
  'InventoryCountController.list': op(
    'stock.count.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'InventoryCountController.cappedCount': op(
    'stock.count.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'InventoryCountController.detail': op(
    'stock.count.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'InventoryCountController.create': op('stock.count', BACK_OFFICE, 'site'),
  'InventoryCountController.open': op('stock.count', BACK_OFFICE, 'site'),
  'InventoryCountController.addLines': op('stock.count', BACK_OFFICE, 'site'),
  'InventoryCountController.writeEntry': op('stock.count', BACK_OFFICE, 'site'),
  'InventoryCountController.finishCounter': op(
    'stock.count',
    BACK_OFFICE,
    'site',
  ),
  'InventoryCountController.cancel': op('stock.count', BACK_OFFICE, 'site'),
  'InventoryCountController.complete': op('stock.adjust', ADMINS, 'site'),
  'InventoryCountController.requestRecount': op('stock.adjust', ADMINS, 'site'),
  'InventoryCountController.postingPreview': op('stock.adjust', ADMINS, 'site'),
  'InventoryCountController.post': op('stock.adjust', ADMINS, 'site', [
    'fiscal_lock',
  ]),
  'BayController.findAll': op('bay.read', BACK_OFFICE_DEMO, 'site'),
  'BayController.findOne': op('bay.read', BACK_OFFICE_DEMO, 'site'),
  'BayController.create': op('bay.create', BACK_OFFICE_DEMO, 'site'),
  'BayController.update': op('bay.update', BACK_OFFICE_DEMO, 'site'),
  'BayController.getDeactivationImpact': op(
    'bay.update',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'BayController.remove': op('bay.delete', BACK_OFFICE, 'site', [
    'business_state',
  ]),
};
