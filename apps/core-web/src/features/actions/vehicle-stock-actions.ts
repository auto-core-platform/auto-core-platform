import { useCallback } from 'react'
import type { TFunction } from 'i18next'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import {
  ArrowLeft,
  BadgeEuro,
  Ban,
  BarChart3,
  Car,
  Printer,
  CheckCircle2,
  Download,
  Megaphone,
  PackageCheck,
  Plus,
  Trash2,
  Undo2,
  Warehouse,
  Wrench,
  KeyRound,
  PencilLine,
} from 'lucide-react'

import type { VehicleStockDetail, VehicleStockRow } from '@/api/vehicle-stock'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { can } from '@/access/access'
import { canOpenVehicleStock } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export const STOCK_PREP_PARAM = 'prep'
export const TEST_DRIVE_PARAM = 'testDrive'
export const MOVE_SITE_PARAM = 'move'

export type VehicleStockListActionContext = {
  navigate: NavigateFunction
}

export type VehicleStockDraftDeleteContext = {
  onDeleteDraft: (purchaseId: string) => void | Promise<void>
}

export type VehicleStockDetailRecord = Pick<
  VehicleStockDetail,
  'id' | 'stock_status' | 'mileage' | 'year' | 'make' | 'model'
> & {
  inventory_role?: VehicleStockDetail['inventory_role']
  /** The running stock-prep order, when there is one: the action then opens it instead of starting another. */
  openPrepOrderId?: string | null
  /** The user can work at another site, so the car can be moved there. */
  hasOtherSite?: boolean
  /** A car with an open sale draft: "sell" opens that draft (AUT-3581). */
  sales?: ReadonlyArray<{ id?: string; status: string }>
  /** Set on a sold car: stock actions no longer apply (AUT-3598). */
  sold_sale?: VehicleStockDetail['sold_sale']
}

export type VehicleStockDetailActionContext = {
  navigate: NavigateFunction
  startPrep: (vehicle: VehicleStockDetailRecord) => void | Promise<void>
}

export type VehiclePurchaseActionRecord = {
  id: string
  isDraft: boolean
}

export type VehiclePurchaseActionContext = {
  navigate: NavigateFunction
  receive: (purchaseId: string) => void | Promise<void>
}

export type VehicleSaleActionRecord = {
  id: string
  vehicleId: string
  isDraft: boolean
  isCancelled: boolean
  isFinalizing: boolean
  isDownloading: boolean
  isSaving: boolean
  /** No recorded purchase price: the sale cannot be invoiced (AUT-3568). */
  purchasePriceMissing?: boolean
  /** False without `vehicle_stock.read`: back then leads to the invoice or the previous page. */
  canOpenStock?: boolean
  invoiceId?: string
  /** Pre-built summary lines for the finalize confirmation. */
  confirmSummary?: string
  /** The buyer is blocked for invoicing (AUT-3573). */
  buyerBlocked?: boolean
  /** The tax type is unanswered, or a trade-in sits on a standard-VAT sale (AUT-3579). */
  taxBlocked?: boolean
  /** The car is out on a loaner booking (AUT-3982). */
  vehicleOnLoan?: boolean
  /** The car's internal order is not finished (AUT-4551). */
  internalOrderOpen?: boolean
  /** The draft has no contract date; it is required before invoicing (AUT-3582). */
  contractDateMissing?: boolean
  /** The trade-in on the form is incomplete or invalid (AUT-3584). */
  tradeInBlocked?: boolean
}

export type VehicleSaleActionContext = {
  navigate: NavigateFunction
  onDownload: () => void
  onFinalize: () => void
  onCancel?: () => void
}

export function isVehicleStockSellable(
  vehicle: Pick<VehicleStockDetailRecord, 'stock_status'>,
): boolean {
  return vehicle.stock_status === 'IN_STOCK' || vehicle.stock_status === 'RESERVED'
}

/** A car that stands on a lot: received and not sold. */
function isVehicleParked(vehicle: Pick<VehicleStockDetailRecord, 'stock_status'>): boolean {
  return vehicle.stock_status !== null && ['IN_STOCK', 'RESERVED', 'IN_PREP'].includes(vehicle.stock_status)
}

/** The car's newest open sale draft; the API lists sales newest first. */
function openSaleDraft({ sales }: Pick<VehicleStockDetailRecord, 'sales'>) {
  return sales?.find((sale): sale is { id: string; status: string } => sale.status === 'DRAFT' && Boolean(sale.id))
}

export type VehicleCostActionRecord = {
  stock_status: string | null
  /** The car's sales at the active site; an invoiced one takes late cost (AUT-3589). */
  sales?: ReadonlyArray<{ status: string }>
  /** The ledger entry a cancel acts on. */
  entryId?: string
}

export type VehicleCostActionContext = {
  openDialog: () => void
  reverse: (entryId: string) => void | Promise<void>
}

/** Same statuses as the API accepts for a car in stock (VehicleCostService): not ordered-only. */
const COST_BOOKABLE_STATUSES: readonly string[] = ['IN_STOCK', 'RESERVED', 'IN_PREP']

export function isVehicleCostBookable(vehicle: Pick<VehicleCostActionRecord, 'stock_status'>): boolean {
  return vehicle.stock_status !== null && COST_BOOKABLE_STATUSES.includes(vehicle.stock_status)
}

/** A sold car takes late cost and credits, too; they count against its sale (AUT-3589). */
export function isVehicleSold(vehicle: Pick<VehicleCostActionRecord, 'stock_status' | 'sales'>): boolean {
  return vehicle.stock_status === null && (vehicle.sales ?? []).some((sale) => sale.status === 'INVOICED')
}

export function createVehicleCostActions(t: TFunction<'vehicleStock'>) {
  const add: EntityActionDefinition<VehicleCostActionRecord, Pick<VehicleCostActionContext, 'openDialog'>> = {
    id: ENTITY_ACTION_IDS.vehicleStockCostAdd,
    kind: 'dialog',
    label: t('stockDetail.cost.add'),
    icon: Plus,
    isAllowed: (access) => can(access, 'vehicle_stock.cost.create'),
    isEnabled: (record) => isVehicleCostBookable(record) || isVehicleSold(record),
    run: (_record, { openDialog }) => openDialog(),
  }

  const reverse: EntityActionDefinition<VehicleCostActionRecord, VehicleCostActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockCostReverse,
    kind: 'run',
    label: t('stockDetail.cost.reverse'),
    icon: Undo2,
    destructive: true,
    confirm: {
      title: t('stockDetail.cost.reverseTitle'),
      description: t('stockDetail.cost.reverseDescription'),
      confirmLabel: t('stockDetail.cost.reverse'),
      cancelLabel: t('stockDetail.cost.keep'),
    },
    isAllowed: (access) => can(access, 'vehicle_stock.cost.reverse'),
    isEnabled: (record) => isVehicleCostBookable(record) && Boolean(record.entryId),
    run: (record, { reverse: reverseCost }) => (record.entryId ? reverseCost(record.entryId) : undefined),
  }

  return { add, reverse }
}

export function createVehicleStockListActions(t: TFunction<'vehicleStock'>) {
  const reports: EntityActionDefinition<object, VehicleStockListActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockReports,
    kind: 'navigate',
    label: t('stockList.reports'),
    icon: BarChart3,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStockReports)
    },
  }

  const sales: EntityActionDefinition<object, VehicleStockListActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockSales,
    kind: 'navigate',
    label: t('stockList.sales'),
    icon: BarChart3,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(`${APP_ROUTE_PATHS.vehicleStockReports}?tab=margin`)
    },
  }

  const createPurchase: EntityActionDefinition<object, VehicleStockListActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockCreatePurchase,
    kind: 'navigate',
    label: t('stockList.addVehicle'),
    icon: Plus,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStockPurchaseNew)
    },
  }

  return { reports, sales, createPurchase }
}

export function createVehicleStockDeleteDraftAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<Pick<VehicleStockRow, 'draft_purchase_id' | 'trade_in_pending'>, VehicleStockDraftDeleteContext> {
  return {
    id: ENTITY_ACTION_IDS.vehicleStockDeleteDraft,
    kind: 'run',
    label: t('shared.delete'),
    icon: Trash2,
    destructive: true,
    confirm: {
      title: t('stockList.deleteDraftTitle'),
      description: t('stockList.deleteDraftConfirm'),
      confirmLabel: t('shared.delete'),
    },
    isAllowed: canOpenVehicleStock,
    // A trade-in belongs to its sale; the server refuses to delete it.
    isEnabled: (row) => Boolean(row.draft_purchase_id) && !row.trade_in_pending,
    run: (row, { onDeleteDraft }) => {
      if (row.draft_purchase_id) {
        return onDeleteDraft(row.draft_purchase_id)
      }
    },
  }
}

export function createVehicleStockDetailActions(t: TFunction<'vehicleStock'>) {
  const back: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockBack,
    kind: 'navigate',
    label: t('stockDetail.backAria'),
    icon: ArrowLeft,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStock)
    },
  }

  const listing: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockListing,
    kind: 'navigate',
    label: t('listing.title'),
    icon: Megaphone,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStockListing.replace(':vehicleId', record.id))
    },
  }

  const stockPrep: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockPrep,
    kind: 'run',
    label: t('stockDetail.stockPrep'),
    labelFor: (record) => (record.openPrepOrderId ? t('stockDetail.openPrep') : t('stockDetail.stockPrep')),
    icon: Wrench,
    isAllowed: canOpenVehicleStock,
    isEnabled: (record) => Boolean(record.openPrepOrderId) || isVehicleStockSellable(record),
    whenUnavailable: 'disable',
    unavailableReason: () => t('stockDetail.unavailableReason'),
    run: (record, { navigate, startPrep }) => {
      if (record.openPrepOrderId) {
        navigate(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', record.openPrepOrderId))
        return
      }
      return startPrep(record)
    },
  }

  const sell: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockSell,
    kind: 'navigate',
    label: t('stockDetail.sell'),
    icon: BadgeEuro,
    isAllowed: canOpenVehicleStock,
    isEnabled: (record) => Boolean(openSaleDraft(record)) || isVehicleStockSellable(record),
    whenUnavailable: 'disable',
    unavailableReason: () => t('stockDetail.unavailableReason'),
    run: (record, { navigate }) => {
      const draft = openSaleDraft(record)
      navigate(
        draft
          ? APP_ROUTE_PATHS.vehicleStockSaleDetail.replace(':id', draft.id)
          : `${APP_ROUTE_PATHS.vehicleStockSaleNew}?vehicleId=${record.id}`,
      )
    },
  }

  /** Opens the dialog on the vehicle page (`?testDrive=1`), from the page button and from Cmd+K. */
  const testDrive: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockTestDrive,
    kind: 'run',
    label: t('testDrive.action'),
    searchKeywords: 'probefahrt test drive probe',
    icon: Car,
    isAllowed: (access) => canOpenVehicleStock(access) && can(access, 'vehicle_sale.create'),
    isEnabled: isVehicleStockSellable,
    whenUnavailable: 'disable',
    unavailableReason: () => t('stockDetail.unavailableReason'),
    run: (record, { navigate }) => {
      navigate(`${APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', record.id)}?${TEST_DRIVE_PARAM}=1`)
    },
  }

  const moveSite: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockDetailActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleStockMoveSite,
    kind: 'dialog',
    label: t('moveSite.action'),
    searchKeywords: 'filiale stellplatz umziehen transfer move site',
    icon: Warehouse,
    isAllowed: (access) => can(access, 'vehicle_stock.move_site'),
    isEnabled: (record) => Boolean(record.hasOtherSite) && isVehicleParked(record),
    run: (record, { navigate }) => {
      navigate(`${APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', record.id)}?${MOVE_SITE_PARAM}=1`)
    },
  }

  return { back, listing, stockPrep, testDrive, sell, moveSite }
}

export function createTestDrivePrintAction(
  t: TFunction<'vehicleStock'>,
): EntityActionDefinition<object, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.vehicleStockTestDrivePrint,
    kind: 'run',
    label: t('testDrive.print.print'),
    icon: Printer,
    isAllowed: (access) => can(access, 'vehicle_sale.read'),
    isEnabled: () => true,
    run: () => window.print(),
  }
}

export type VehicleStockReservationActionContext = {
  reserve: () => void
  change: () => void
  release: () => void
}

/** Reservation buttons of the stock detail; the panel asks for confirmation before it changes or releases. */
export function createVehicleStockReservationActions(t: TFunction<'vehicleStock'>) {
  const make = (
    id: EntityActionDefinition<VehicleStockDetailRecord, VehicleStockReservationActionContext>['id'],
    label: string,
    key: keyof VehicleStockReservationActionContext,
  ): EntityActionDefinition<VehicleStockDetailRecord, VehicleStockReservationActionContext> => ({
    id,
    kind: 'run',
    label,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, context) => context[key](),
  })
  return {
    reserve: make(ENTITY_ACTION_IDS.vehicleStockReserve, t('reservation.reserve'), 'reserve'),
    change: make(ENTITY_ACTION_IDS.vehicleStockReserveChange, t('reservation.change'), 'change'),
    release: make(ENTITY_ACTION_IDS.vehicleStockReserveRelease, t('reservation.release'), 'release'),
  }
}

export function createVehiclePurchaseActions(t: TFunction<'vehicleStock'>) {
  const back: EntityActionDefinition<VehiclePurchaseActionRecord, VehiclePurchaseActionContext> = {
    id: ENTITY_ACTION_IDS.vehiclePurchaseBack,
    kind: 'navigate',
    label: t('purchase.backAria'),
    icon: ArrowLeft,
    isAllowed: canOpenVehicleStock,
    isEnabled: () => true,
    run: (_record, { navigate }) => {
      navigate(APP_ROUTE_PATHS.vehicleStock)
    },
  }

  const receive: EntityActionDefinition<VehiclePurchaseActionRecord, VehiclePurchaseActionContext> = {
    id: ENTITY_ACTION_IDS.vehiclePurchaseReceive,
    kind: 'run',
    label: t('purchase.receive'),
    icon: PackageCheck,
    isAllowed: canOpenVehicleStock,
    isEnabled: (record) => Boolean(record.id) && record.isDraft,
    whenUnavailable: 'disable',
    run: (record, { receive: receiveFn }) => receiveFn(record.id),
  }

  return { back, receive }
}

export function vehicleSaleBackLabel(
  t: TFunction<'vehicleStock'>,
  vehicleId: string,
  withoutStock?: { invoiceId?: string },
): string {
  if (withoutStock) return withoutStock.invoiceId ? t('sale.backToInvoiceAria') : t('sale.backGenericAria')
  return vehicleId ? t('sale.backToVehicleAria') : t('sale.backAria')
}

/** A fact of the sale that keeps it from being invoiced. */
function hasInvoiceBlocker(record: VehicleSaleActionRecord): boolean {
  return [
    record.buyerBlocked,
    record.purchasePriceMissing,
    record.taxBlocked,
    record.vehicleOnLoan,
    record.internalOrderOpen,
    record.contractDateMissing,
    record.tradeInBlocked,
  ].some(Boolean)
}

export function createVehicleSaleActions(t: TFunction<'vehicleStock'>) {
  const back: EntityActionDefinition<VehicleSaleActionRecord, VehicleSaleActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleBack,
    kind: 'navigate',
    label: t('sale.backAria'),
    labelFor: (record) =>
      vehicleSaleBackLabel(t, record.vehicleId, record.canOpenStock === false ? { invoiceId: record.invoiceId } : undefined),
    icon: ArrowLeft,
    isAllowed: (access) => canOpenVehicleStock(access) || can(access, 'vehicle_sale.read'),
    isEnabled: () => true,
    run: (record, { navigate }) => {
      if (record.canOpenStock === false) {
        if (record.invoiceId) navigate(APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', record.invoiceId))
        else if (window.history.state?.idx > 0) navigate(-1)
        else navigate('/')
        return
      }
      navigate(record.vehicleId ? `/vehicle-stock/${record.vehicleId}` : APP_ROUTE_PATHS.vehicleStock)
    },
  }

  const downloadKaufvertrag: EntityActionDefinition<VehicleSaleActionRecord, VehicleSaleActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleDownloadKaufvertrag,
    kind: 'run',
    label: t('sale.downloadKaufvertrag'),
    icon: Download,
    isAllowed: canOpenVehicleStock,
    isEnabled: (record) =>
      Boolean(record.id) &&
      !record.isFinalizing &&
      !record.isDownloading &&
      !record.isSaving &&
      !record.isCancelled,
    whenUnavailable: 'disable',
    run: (_record, { onDownload }) => onDownload(),
  }

  const finalize: EntityActionDefinition<VehicleSaleActionRecord, VehicleSaleActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleFinalize,
    kind: 'run',
    label: t('sale.finalizeInvoice'),
    icon: CheckCircle2,
    isAllowed: canOpenVehicleStock,
    isEnabled: (record) =>
      Boolean(record.id) &&
      record.isDraft &&
      !record.isFinalizing &&
      !record.isSaving &&
      !hasInvoiceBlocker(record),
    whenUnavailable: 'disable',
    confirm: (record) => ({
      title: t('sale.confirm.title'),
      description: record.confirmSummary ?? t('sale.confirm.irreversible'),
      confirmLabel: t('sale.confirm.confirmLabel'),
    }),
    run: (_record, { onFinalize }) => onFinalize(),
  }

  // AUT-4543: the dialog asks for the reason.
  const cancel: EntityActionDefinition<VehicleSaleActionRecord, VehicleSaleActionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleCancel,
    kind: 'dialog',
    label: t('sale.cancel.action'),
    searchKeywords: 'storno stornieren abbrechen verwerfen cancel',
    icon: Ban,
    isAllowed: (access) => can(access, 'vehicle_sale.cancel'),
    isEnabled: (record) => Boolean(record.id) && record.isDraft && !record.isFinalizing,
    run: (_record, { onCancel }) => onCancel?.(),
  }

  return { back, downloadKaufvertrag, finalize, cancel }
}

export type VehicleSaleCorrectionRecord = {
  id: string
  isInvoiced: boolean
  handedOver: boolean
}

export type VehicleSaleCorrectionContext = {
  openHandover: () => void
  openCorrection: () => void
}

/** AUT-3582: what stays editable after the invoice — the handover, and a reasoned warranty correction. */
export function createVehicleSaleCorrectionActions(t: TFunction<'vehicleStock'>) {
  const recordHandover: EntityActionDefinition<VehicleSaleCorrectionRecord, VehicleSaleCorrectionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleRecordHandover,
    kind: 'dialog',
    label: t('sale.correction.recordHandover'),
    searchKeywords: 'übergabe übergeben handover',
    icon: KeyRound,
    isAllowed: (access) => can(access, 'vehicle_sale.gewaehrleistung.correct'),
    isEnabled: (record) => record.isInvoiced && !record.handedOver,
    run: (_record, { openHandover }) => openHandover(),
  }

  const correctWarranty: EntityActionDefinition<VehicleSaleCorrectionRecord, VehicleSaleCorrectionContext> = {
    id: ENTITY_ACTION_IDS.vehicleSaleCorrectWarranty,
    kind: 'dialog',
    label: t('sale.correction.correct'),
    searchKeywords: 'gewährleistung vertragsdatum verbraucher warranty',
    icon: PencilLine,
    isAllowed: (access) => can(access, 'vehicle_sale.gewaehrleistung.correct'),
    isEnabled: (record) => record.isInvoiced,
    run: (_record, { openCorrection }) => openCorrection(),
  }

  return { recordHandover, correctWarranty }
}

/**
 * Stock prep opens the scope dialog on the vehicle page (`?prep=1`); nothing is created until it is confirmed.
 * Works from the page button and from Cmd+K on any page.
 */
export function useStartVehicleStockPrep() {
  const navigate = useNavigate()
  return useCallback(
    (record: VehicleStockDetailRecord) => {
      navigate(`${APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', record.id)}?${STOCK_PREP_PARAM}=1`)
    },
    [navigate],
  )
}
