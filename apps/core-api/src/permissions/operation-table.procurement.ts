import {
  ADMINS_ACCOUNTING,
  BACK_OFFICE,
  BACK_OFFICE_ACCOUNTING,
  BACK_OFFICE_DEMO,
  BACK_OFFICE_DEMO_ACCOUNTING,
  op,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

/**
 * Role decision (AUT-3257, replaces AUT-1521): ACCOUNTING captures, edits, copies, deletes drafts, attaches the
 * document, posts, cancels and pays purchase invoices. SALES captures and posts but no longer pays or cancels
 * payments, so a SALES member cannot take an invented bill to payment alone. ACCOUNTING can do so by product
 * decision.
 * Role decision (AUT-1826, extended by AUT-3257): ACCOUNTING reads vendors (list, detail, payables, invoices, bank
 * history, unbilled receipts), creates them (with the duplicate check) and updates them (vendor.update: bank and tax
 * data, but also contact data, payment terms, brands and activate/deactivate). Delete stays with back office.
 * ACCOUNTING holds no brand.read (AUT-2138): the web loads no brands for it.
 * Role decision (AUT-1554): purchase order read (list, capped count, detail, items) stays with back office and
 * DEMO. ACCOUNTING holds none, so the web hides the menu entry, closes list and detail to the no-access state
 * and offers no order action. Giving ACCOUNTING read access (invoice matching) needs a change here first.
 */
export const PROCUREMENT_OPERATIONS: OperationTable = {
  // AUT-4593: parts on order that are no longer needed.
  'PartCancellationController.list': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.onOrder': op(
    'parts.requisition.read',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.wish': op(
    'parts.requisition.read',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.requestDraft': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.request': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.answer': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PartCancellationController.decide': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  // AUT-3298: returns of goods to the supplier.
  'SupplierReturnController.list': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.get': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.listRules': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.channel': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.pdf': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.file': op(
    'purchase.order.read',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.create': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.approve': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.send': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.cancel': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.resolve': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.credit': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.closeLine': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.saveRule': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'SupplierReturnController.removeRule': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseController.createPurchaseOrder': op(
    'purchase.order.create',
    BACK_OFFICE,
    'site',
  ),
  // AUT-3300: one delivery across several orders of one supplier.
  'PurchaseDeliveryController.listVendors': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseDeliveryController.openDelivery': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseDeliveryController.orderTargets': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseDeliveryController.receive': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'DirectReceiptController.create': op(
    ['purchase.order.create', 'purchase.order.receive'],
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'DirectReceiptController.check': op(
    ['purchase.order.create', 'purchase.order.receive'],
    BACK_OFFICE,
    'site',
  ),
  'PurchaseController.receiveItems': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.reverseReceipt': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.correctReceipt': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseReplacementController.preview': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseReplacementController.replace': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseReplacementController.undo': op(
    'purchase.order.receive',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.markAsSent': op(
    'purchase.order.send',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.cancel': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.send': op('purchase.order.send', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'PurchaseController.supplierInformed': op(
    'purchase.order.send',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.getPdf': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseReplenishmentController.findProposals': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'PurchaseController.findAll': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.cappedCount': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.listReceipts': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.findOne': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.getHistory': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.update': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.remove': op(
    'purchase.order.delete',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.getPurchaseOrderItems': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.getPurchaseOrderItem': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'PurchaseController.addItems': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  // AUT-3137: the stock API leaves purchase prices out for SALES, so ordering and billing read them here.
  'PurchasePartCostController.forOrder': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
  ),
  'PurchasePartCostController.forInvoice': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'PurchaseController.updateItem': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'PurchaseController.deleteItem': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OrderFileController.overview': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'OrderFileController.setOrderType': op(
    'purchase.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OrderFileController.download': op(
    'purchase.order.send',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OrderFileController.confirm': op(
    'purchase.order.send',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'OrderSetupController.listFormats': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'OrderSetupController.createFormat': op(
    'purchase.order.send',
    BACK_OFFICE,
    'tenant',
  ),
  'OrderSetupController.updateFormat': op(
    'purchase.order.send',
    BACK_OFFICE,
    'tenant',
  ),
  'OrderSetupController.removeFormat': op(
    'purchase.order.send',
    BACK_OFFICE,
    'tenant',
  ),
  'OrderSetupController.saveSetting': op(
    'purchase.order.send',
    BACK_OFFICE,
    'tenant',
  ),
  'OrderSetupController.removeSetting': op(
    'purchase.order.send',
    BACK_OFFICE,
    'tenant',
  ),
  'OrderSetupController.preview': op(
    'purchase.order.send',
    BACK_OFFICE,
    'site',
  ),
  'OrderSetupController.previewOrders': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'site',
  ),
  'OrderSetupController.listSettings': op(
    'purchase.order.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  // AUT-4301: received supplier e-invoices; the service checks the company of each receipt.
  'SupplierEInvoiceController.upload': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.findAll': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.findOne': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.getComparison': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.createDraft': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.attach': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'SupplierEInvoiceController.validate': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.getOriginal': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SupplierEInvoiceController.getXml': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.create': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.findAll': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.cappedCount': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.summary': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.taxPolicy': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.postingLock': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.duplicateCheck': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.findOne': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.update': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  // AUT-2882: assigns the legal entity of a bill for the accounting export, also after posting.
  'PurchaseInvoiceController.assignLegalEntity': op(
    'purchase.invoice.post',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.uploadDocument': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'PurchaseInvoiceController.downloadDocument': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.post': op(
    'purchase.invoice.post',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'PurchaseInvoiceController.cancel': op(
    'purchase.invoice.post',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'PurchaseInvoiceController.counterEntry': op(
    'purchase.invoice.post',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'PurchaseInvoiceController.returnToVendor': op(
    'purchase.invoice.post',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'PurchaseInvoiceController.copyAsDraft': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'PurchaseInvoiceController.pay': op(
    'purchase.invoice.pay',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  // AUT-4911: everyone who works on bills marks one "do not pay"; only those who pay remove the mark.
  'PurchaseInvoiceHoldController.set': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'PurchaseInvoiceHoldController.release': op(
    'purchase.invoice.pay',
    ADMINS_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'PurchaseInvoiceController.cancelPayment': op(
    'purchase.invoice.pay',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'PurchaseInvoiceController.remove': op(
    'purchase.invoice.delete',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'PurchaseInvoiceController.removeLine': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  // AUT-2779 supplier credit notes: recorded like bills, offset like payments.
  'VendorCreditNoteController.list': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'VendorCreditNoteController.expected': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'VendorCreditNoteController.costTypeProposal': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'VendorCreditNoteController.setCostType': op(
    'purchase.invoice.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  'VendorCreditNoteController.create': op(
    'purchase.invoice.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['fiscal_lock'],
  ),
  'VendorCreditNoteController.downloadDocument': op(
    'purchase.invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'VendorCreditNoteController.offset': op(
    'purchase.invoice.pay',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'VendorController.create': op(
    'vendor.create',
    BACK_OFFICE_ACCOUNTING,
    'tenant',
  ),
  'VendorController.findAll': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.cappedCount': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.findDuplicates': op(
    'vendor.create',
    BACK_OFFICE_ACCOUNTING,
    'tenant',
  ),
  'VendorController.findOne': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.update': op(
    'vendor.update',
    BACK_OFFICE_ACCOUNTING,
    'tenant',
  ),
  'VendorController.payablesByVendor': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.getPayables': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.getInvoices': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.getArticles': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  // AUT-3712: purchasing keeps the supplier articles; accounting has no part search.
  'VendorArticleController.create': op(
    'purchase.order.update',
    BACK_OFFICE,
    'tenant',
  ),
  'VendorArticleController.update': op(
    'purchase.order.update',
    BACK_OFFICE,
    'tenant',
  ),
  'VendorArticleController.remove': op(
    'purchase.order.update',
    BACK_OFFICE,
    'tenant',
  ),
  'VendorController.getOpenOrders': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.getBankHistory': op(
    'vendor.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'VendorController.remove': op('vendor.delete', BACK_OFFICE, 'tenant', [
    'business_state',
  ]),
  'VendorUnbilledController.getUnbilledReceipts': op(
    'vendor.unbilled_receipts.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'VendorUnbilledController.getVehiclePurchases': op(
    'vendor.unbilled_receipts.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'BrandController.create': op('brand.create', BACK_OFFICE, 'tenant'),
  'BrandController.findAll': op('brand.read', BACK_OFFICE_DEMO, 'tenant'),
  'BrandController.findOne': op('brand.read', BACK_OFFICE_DEMO, 'tenant'),
  'BrandController.update': op('brand.update', BACK_OFFICE, 'tenant'),
  'BrandController.merge': op('brand.update', BACK_OFFICE, 'tenant'),
  'BrandController.remove': op('brand.delete', BACK_OFFICE, 'tenant', [
    'business_state',
  ]),
};
