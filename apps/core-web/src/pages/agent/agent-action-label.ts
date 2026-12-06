import type { TFunction } from 'i18next'

/** i18n key segment for an action type: dots would read as nesting, so `a.b` becomes `a_b`. */
const actionKey = (actionType: string) => actionType.replace(/\./g, '_')

/**
 * Plain-language title for an agent action type, shared by the approval card and
 * the Activity table. With an order number, line actions name the order. Types
 * without a translation fall back to the generic label, never the raw type.
 */
export function resolveActionLabel(
  t: TFunction<'agent'>,
  actionType: string,
  orderNumber?: string | null,
): string {
  const key = `actionTypes.${actionKey(actionType)}`
  const fallback = t('actionTypes.generic')
  if (orderNumber) {
    const withOrder = t(`${key}.withOrder`, { orderNumber, defaultValue: '' })
    if (withOrder) return withOrder
  }
  return t(`${key}.label`, { defaultValue: fallback })
}
