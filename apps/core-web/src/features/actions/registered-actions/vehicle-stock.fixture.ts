import type { TFunction } from 'i18next'

import {
  createArrivalSaveActions,
  createArrivalStatusActions,
  createTransportClaimActions,
} from '../vehicle-arrival-actions'
import { listVehicleListingActions } from '../vehicle-listing-actions'
import { createVehicleNovaDocumentAction, createVehicleNovaSaveAction } from '../vehicle-nova-actions'
import { createVehiclePhotoActions } from '../vehicle-photo-actions'
import { createPurchaseContractActions } from '../vehicle-purchase-contract-actions'
import { createVehiclePurchaseAddPriceAction } from '../vehicle-purchase-price-actions'
import { createVehiclePurchaseReverseAction } from '../vehicle-purchase-reversal-actions'
import { createVehicleLoanActions } from '../vehicle-loan-actions'
import { createVehicleSaleFinancingActions } from '../vehicle-sale-financing-actions'
import { createVehicleSaleLineActions } from '../vehicle-sale-line-actions'
import { createVehicleSaleReverseAction } from '../vehicle-sale-reversal-actions'
import { createTradeInValueActions } from '../vehicle-sale-trade-in-value-actions'
import {
  createVehicleOrderActions,
  createVehicleOrderCustomerActions,
  createVehicleOrderDateAction,
  createVehicleOrderDocumentAction,
  createVehicleOrderListActions,
} from '../vehicle-order-actions'
import {
  createTestDrivePrintAction,
  createVehicleCostActions,
  createVehiclePurchaseActions,
  createVehicleSaleActions,
  createVehicleSaleCorrectionActions,
  createVehicleStockDeleteDraftAction,
  createVehicleStockDetailActions,
  createVehicleStockListActions,
  createVehicleStockReservationActions,
} from '../vehicle-stock-actions'
import { listVehicleStockReportsActions } from '../vehicle-stock-reports-actions'
import {
  createVehiclePurchaseConfirmTaxAction,
  createVehicleSaleMarginWaiverAction,
} from '../vehicle-tax-actions'

const tVehicleStock = ((key: string) => key) as TFunction<'vehicleStock'>
const tFinance = ((key: string) => key) as TFunction<'finance'>

export const registeredVehicleStockActions = () => [
  ...Object.values(createVehicleCostActions(tVehicleStock)),
  ...Object.values(createArrivalSaveActions(tVehicleStock)),
  ...Object.values(createArrivalStatusActions(tVehicleStock)),
  ...Object.values(createTransportClaimActions(tVehicleStock)),
  createVehicleNovaDocumentAction(tVehicleStock),
  createVehicleNovaSaveAction(tVehicleStock),
  ...Object.values(createVehicleOrderListActions(tVehicleStock)),
  ...Object.values(createVehicleOrderActions(tVehicleStock)),
  createVehicleOrderDateAction(tVehicleStock),
  ...Object.values(createVehicleOrderCustomerActions(tVehicleStock)),
  createVehicleOrderDocumentAction(tVehicleStock),
  ...Object.values(createVehiclePhotoActions(tVehicleStock)),
  ...Object.values(createVehiclePurchaseActions(tVehicleStock)),
  createVehiclePurchaseConfirmTaxAction(tVehicleStock),
  createVehiclePurchaseReverseAction(tVehicleStock, true),
  ...Object.values(createVehicleLoanActions(tVehicleStock)),
  createVehiclePurchaseAddPriceAction(tVehicleStock),
  ...Object.values(createPurchaseContractActions(tVehicleStock)),
  ...Object.values(createVehicleSaleActions(tVehicleStock)),
  ...Object.values(createVehicleSaleCorrectionActions(tVehicleStock)),
  ...Object.values(createVehicleSaleLineActions(tVehicleStock)),
  ...Object.values(createVehicleSaleFinancingActions(tVehicleStock)),
  createVehicleSaleMarginWaiverAction(tVehicleStock),
  createVehicleSaleReverseAction(tFinance, true),
  ...Object.values(createTradeInValueActions(tVehicleStock)),
  createVehicleStockDeleteDraftAction(tVehicleStock),
  ...Object.values(createVehicleStockDetailActions(tVehicleStock)),
  createTestDrivePrintAction(tVehicleStock),
  ...Object.values(createVehicleStockListActions(tVehicleStock)),
  ...Object.values(createVehicleStockReservationActions(tVehicleStock)),
  ...listVehicleListingActions(tVehicleStock),
  ...listVehicleStockReportsActions(tVehicleStock),
]
