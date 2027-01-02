import type { TFunction } from 'i18next'

import type { PermissionId } from '@/access/access'

export type SensitiveCategory = 'discount' | 'purchasePrice' | 'cancel' | 'stockCorrection' | 'monthClose'

/**
 * Rights the editor marks before they are granted (AUT-4919). Typed with `PermissionId`, so a renamed identifier
 * fails the type check. There is no discount limit per role yet: "discount" marks the rights through which a
 * discount can be entered.
 */
const SENSITIVE: Readonly<Partial<Record<PermissionId, SensitiveCategory>>> = {
  'customer.payment_terms.update': 'discount',
  'invoice.draft.create': 'discount',
  'invoice.draft.edit': 'discount',
  'invoice.issue': 'discount',
  'sales.order.create': 'discount',
  'sales.order.update': 'discount',
  'workshop.task.lines.edit': 'discount',
  'vehicle_sale.create': 'discount',
  'vehicle_sale.update': 'discount',
  'credit_note.create': 'discount',
  'credit_note.edit': 'discount',
  'labor.price_group.manage': 'discount',

  'stock.cost.read': 'purchasePrice',
  'stock.count.value.read': 'purchasePrice',
  'stock.valuation.read': 'purchasePrice',
  'purchase.order.read': 'purchasePrice',
  'purchase.invoice.read': 'purchasePrice',
  'vendor.unbilled_receipts.read': 'purchasePrice',
  'vehicle_purchase.read': 'purchasePrice',
  'vehicle_purchase.payable.read': 'purchasePrice',
  'vehicle_stock.cost.read': 'purchasePrice',
  'vehicle_stock.report.margin': 'purchasePrice',
  'finance.gross_profit.read': 'purchasePrice',

  'cash_register.payment.correct': 'cancel',
  'credit_note.finalize': 'cancel',
  'credit_note.void': 'cancel',
  'fiscal_receipt.cancel': 'cancel',
  'hr.leave.cancel': 'cancel',
  'invoice.transfer.reverse': 'cancel',
  'loaner.booking.cancel': 'cancel',
  'stock.transfer.cancel': 'cancel',
  'vehicle_order.cancel': 'cancel',
  'vehicle_purchase.cancel': 'cancel',
  'vehicle_purchase.reverse': 'cancel',
  'vehicle_sale.cancel': 'cancel',
  'vehicle_sale.reverse': 'cancel',
  'vehicle_stock.cost.reverse': 'cancel',

  'stock.adjust': 'stockCorrection',
  'stock.adjust.override_value': 'stockCorrection',

  'finance.closing.post': 'monthClose',
  'finance.lock_date.advance': 'monthClose',
}

export function sensitiveCategoryOf(id: string): SensitiveCategory | null {
  return (SENSITIVE as Readonly<Record<string, SensitiveCategory>>)[id] ?? null
}

export function sensitiveCategoryName(t: TFunction<'settings'>, category: SensitiveCategory): string {
  const names: Record<SensitiveCategory, string> = {
    discount: t('team.roles.sensitive.discount'),
    purchasePrice: t('team.roles.sensitive.purchasePrice'),
    cancel: t('team.roles.sensitive.cancel'),
    stockCorrection: t('team.roles.sensitive.stockCorrection'),
    monthClose: t('team.roles.sensitive.monthClose'),
  }
  return names[category]
}
