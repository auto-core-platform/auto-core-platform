import type { components } from './generated/openapi'

type OpenApiSchemas = components['schemas']

export type InventoryItem = OpenApiSchemas['InventoryItemResponseDto'] & {
    category?: string
    /** Detail only: end of the supersession chain with its available quantity. */
    available_successor?: OpenApiSchemas['InventoryAvailableSuccessorDto'] | null
}

export type InventoryStockByLocation = OpenApiSchemas['InventoryStockByLocationDto']

export type InventorySiteItemStock = OpenApiSchemas['InventorySiteItemStockDto']

export type InventoryOtherSiteStock = OpenApiSchemas['InventoryOtherSiteStockDto']

export type InventoryTransaction = OpenApiSchemas['InventoryTransactionResponseDto']

/** Client-normalized inventory list. The query hook maps API `pageSize` onto `limit`. */
export interface InventoryResponse {
    data: InventoryItem[]
    meta: {
        total: number
        page: number
        limit: number
        pageCount: number
    }
}

export type Vendor = OpenApiSchemas['VendorResponseDto']
export type VendorOpenOrders = OpenApiSchemas['VendorOpenOrdersResponseDto']
export type VendorOpenOrder = OpenApiSchemas['VendorOpenOrderResponseDto']
export type VendorHistoryEntry = OpenApiSchemas['VendorHistoryEntryResponseDto']
export type VendorHistoryChange = VendorHistoryEntry['changes'][number]
export type Brand = OpenApiSchemas['BrandResponseDto']
export type Customer = OpenApiSchemas['CustomerResponseDto']
export type CustomerPaymentMode = OpenApiSchemas['CustomerPaymentMode']
export type Vehicle = OpenApiSchemas['VehicleResponseDto']

export type SalesOrder = OpenApiSchemas['SalesOrderResponseDto']
export type SalesOrderStatus = SalesOrder['status']
export type SalesOrderItem = SalesOrder['items'][number]

export type Invoice = OpenApiSchemas['InvoiceResponseDto']
/** A row of the offset list: no line items, those only come with the detail view (AUT-2538). */
export type InvoiceListEntry = OpenApiSchemas['InvoiceListEntryResponseDto']
export type InvoiceStatus = Invoice['status']
export type InvoiceItem = Invoice['items'][number]
export type DiscountType = NonNullable<Invoice['global_discount_type']>

export type PurchaseOrder = OpenApiSchemas['PurchaseOrderResponseDto']
export type PurchaseOrderStatus = PurchaseOrder['status']
export type PurchaseOrderItem = PurchaseOrder['items'][number]
export type PurchaseOrderJobReservation = NonNullable<PurchaseOrderItem['job_reservation']>
export type PartsShortage = OpenApiSchemas['PartsShortageResponseDto']
export type PartsRequisition = OpenApiSchemas['PartsRequisitionResponseDto']
export type PurchaseReceipt = OpenApiSchemas['PurchaseReceiptResponseDto']

export type PurchaseInvoice = OpenApiSchemas['PurchaseInvoiceResponseDto']
export type PurchaseInvoiceStatus = PurchaseInvoice['status']
export type PurchaseInvoicePayment = NonNullable<PurchaseInvoice['payments']>[number]
export type RecordPurchaseInvoicePaymentDto = OpenApiSchemas['RecordPurchaseInvoicePaymentDto']
export type PurchaseInvoiceLine = PurchaseInvoice['lines'][number]
export type CreatePurchaseInvoiceDto = OpenApiSchemas['CreatePurchaseInvoiceDto']
export type UpdatePurchaseInvoiceDto = OpenApiSchemas['UpdatePurchaseInvoiceDto']
export type PurchaseInvoiceLineDto = CreatePurchaseInvoiceDto['items'][number]
export type UnbilledReceiptItem = OpenApiSchemas['UnbilledReceiptItemDto']

export type FinanceSettings = OpenApiSchemas['FinanceSettingsResponseDto']
export type RevenueGroup = OpenApiSchemas['RevenueGroupResponseDto']
export type CostBearer = NonNullable<OpenApiSchemas['WorkshopTaskResponseDto']['cost_bearer']>
export type CreateDraftInvoiceResponse = OpenApiSchemas['CreateDraftInvoiceResponseDto']
export type CostBearerPayer = OpenApiSchemas['CostBearerPayerResponseDto']

export type CatalogProviderSettings = OpenApiSchemas['CatalogProviderSettingsResponseDto']
export type CatalogProviderOemConcern = CatalogProviderSettings['oemConcerns'][number]
export type UpdateCatalogProviderSettingsPayload =
  OpenApiSchemas['UpdateCatalogProviderSettingsDto']

export type WorkshopOrderStatus = OpenApiSchemas['WorkshopOrderResponseDto']['status']
export type WorkshopTaskStatus = OpenApiSchemas['WorkshopTaskResponseDto']['status']
export type WorkshopLineItemType = OpenApiSchemas['WorkshopTaskLineItemResponseDto']['type']
export type WorkshopTaskLineItem = OpenApiSchemas['WorkshopTaskLineItemResponseDto']

/** Client-normalized line item: OpenAPI cannot express snake/camel qty aliases. */
export interface NormalizedWorkshopTaskLineItem {
    id?: string
    type?: WorkshopLineItemType
    itemNo?: string
    description?: string
    qty: number
    unitPrice: number
    quantity: number
}

export type WorkshopTask = Omit<
    OpenApiSchemas['WorkshopTaskResponseDto'],
    'lineItems' | 'createdAt' | 'updatedAt'
> & {
    lineItems?: WorkshopTaskLineItem[]
    createdAt?: string
    updatedAt?: string
}

export type WorkshopOrder = Omit<
    OpenApiSchemas['WorkshopOrderResponseDto'],
    'tasks' | 'invoice' | 'updatedAt'
> & {
    mechanic_id?: string | null
    mechanicId?: string | null
    bay_id?: string | null
    bayId?: string | null
    scheduled_start_at?: string | null
    scheduledStartAt?: string | null
    scheduled_end_at?: string | null
    scheduledEndAt?: string | null
    /** AUT-3915: set while the order is an accepted appointment whose intake can be taken back. */
    intakeUndoOffered?: boolean
    /** AUT-4028: the cancellation can be taken back. */
    cancelReopenOffered?: boolean
    tasks?: WorkshopTask[]
    invoice?: OpenApiSchemas['WorkshopInvoiceSummaryDto'] | null
    updatedAt?: string
}

export type WorkshopPickLineItemPayload =
    OpenApiSchemas['PickWorkshopPartsLineDto']
export type WorkshopPartRequest = OpenApiSchemas['WorkshopPartRequestDto']
export type WorkshopPickPartsPayload = OpenApiSchemas['PickWorkshopPartsDto']
export type WorkshopPickPartsResponse =
    OpenApiSchemas['PickWorkshopPartsResponseDto']

export type WarrantyClaim = OpenApiSchemas['WarrantyClaimResponseDto']
export type WarrantyClaimLine = OpenApiSchemas['WarrantyClaimLineResponseDto']
export type WarrantyClaimType = WarrantyClaim['type']
export type WarrantyClaimStatus = WarrantyClaim['status']
export type CreateWarrantyClaimPayload = OpenApiSchemas['CreateWarrantyClaimDto']
export type UpdateWarrantyClaimPayload = OpenApiSchemas['UpdateWarrantyClaimDto']
export type WarrantyClaimListResponse = OpenApiSchemas['WarrantyClaimListResponseDto']
export type WarrantyApproval = OpenApiSchemas['WarrantyApprovalResponseDto']
export type WarrantyApprovalHint = WarrantyApproval['hints'][number]
export type WarrantyApprovalListResponse = OpenApiSchemas['WarrantyApprovalListResponseDto']
export type CreateWarrantyApprovalPayload = OpenApiSchemas['CreateWarrantyApprovalDto']
export type AnswerWarrantyApprovalPayload = OpenApiSchemas['AnswerWarrantyApprovalDto']
export type ApplyWarrantyApprovalPayload = OpenApiSchemas['ApplyWarrantyApprovalDto']

export interface NormalizedWorkshopTask extends Omit<WorkshopTask, 'lineItems'> {
    lineItems?: NormalizedWorkshopTaskLineItem[]
}

export interface NormalizedWorkshopOrder extends Omit<WorkshopOrder, 'tasks'> {
    tasks?: NormalizedWorkshopTask[]
}

export interface NormalizedCustomer extends Customer {
    workshop_orders?: NormalizedWorkshopOrder[]
}

export type WorkshopSearchResponse = OpenApiSchemas['WorkshopSearchResponseDto']

export type LaborOperationSearchItem = OpenApiSchemas['LaborOperationSearchItemDto']
export type LaborOperationSearchResponse =
    OpenApiSchemas['LaborOperationSearchResponseDto']

export type CatalogLaborSearchItem = OpenApiSchemas['CatalogLaborSearchItemDto']
export type CatalogPartSearchItem = OpenApiSchemas['CatalogPartSearchItemDto']
export type CatalogSearchResponse = OpenApiSchemas['CatalogSearchResponseDto']

export type CatalogSearchConcern = 'PARTS' | 'LABOR'
export type CatalogSearchSource = 'AUTO' | 'OEM' | 'AFTERMARKET'
export type CatalogExternalSearchResponse = OpenApiSchemas['CatalogExternalSearchResponseDto']
export type CatalogExternalPartsItem = OpenApiSchemas['CatalogExternalPartsItemDto']
export type CatalogExternalLaborItem = OpenApiSchemas['CatalogExternalLaborItemDto']
export type CatalogAssemblyGroupsResponse = OpenApiSchemas['CatalogAssemblyGroupsResponseDto']
export type CatalogAssemblyGroupNode = OpenApiSchemas['CatalogAssemblyGroupNodeDto']

export type CreateWorkshopOrderPayload = OpenApiSchemas['CreateWorkshopOrderDto']
export type RegisterIntakePayload = OpenApiSchemas['RegisterIntakeDto']

export type MarginRule = OpenApiSchemas['MarginRuleResponseDto']
export type MarginRoundingStrategy = MarginRule['rounding']
export type CreateMarginRulePayload = OpenApiSchemas['CreateMarginRuleDto']
export type UpdateMarginRulePayload = OpenApiSchemas['UpdateMarginRuleDto']
export type PreviewMarginRulePayload = OpenApiSchemas['PreviewMarginRuleDto']
export type MarginRulePreview = OpenApiSchemas['MarginRulePreviewResponseDto']
export type PriceJumpThreshold = OpenApiSchemas['PriceJumpThresholdResponseDto']
export type UpdatePriceJumpThresholdPayload =
  OpenApiSchemas['UpdatePriceJumpThresholdDto']

export interface VendorArticle {
  id: string
  tenant_id: string
  vendor_id: string
  catalog_item_id: string
  vendor_article_no: string
  last_cost?: number | string | null
  last_cost_at?: string | null
  last_rrp?: number | string | null
  catalog_item?: {
    id: string
    sku: string
    name: string
  }
  createdAt?: string
  updatedAt?: string
}

export type OrderCostBearerSummary = OpenApiSchemas['OrderCostBearerSummaryDto']
export type OrderCostBearerGroup = OpenApiSchemas['OrderCostBearerGroupDto']
export type WarrantyPayerOptions = OpenApiSchemas['WarrantyPayerOptionsDto']
export type WorkshopInvoiceSummary = OpenApiSchemas['WorkshopInvoiceSummaryDto']
export type DeliveryVendor = OpenApiSchemas['DeliveryVendorDto']
export type DeliveryTargets = OpenApiSchemas['DeliveryTargetsDto']
export type OpenDelivery = OpenApiSchemas['OpenDeliveryDto']
export type ReceiveDeliveryRequest = OpenApiSchemas['ReceiveDeliveryDto']
export type ReceivedDelivery = OpenApiSchemas['ReceivedDeliveryDto']
