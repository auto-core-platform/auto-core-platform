import type { TFunction } from 'i18next'
import mcpWriteToolActionTypes from './mcp-write-tool-action-types.json'

/** i18n key segment for an action type: dots would read as nesting, so `a.b` becomes `a_b`. */
const actionKey = (actionType: string) => actionType.replace(/\./g, '_')

/** The activity log records an MCP write as `mcp.<tool>`; it carries the title of the action the tool performs. */
export const MCP_ACTION_ALIASES: ReadonlyMap<string, string> = new Map(
  Object.entries(mcpWriteToolActionTypes).map(([tool, actionType]) => [`mcp.${tool}`, actionType]),
)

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
  const key = `actionTypes.${actionKey(MCP_ACTION_ALIASES.get(actionType) ?? actionType)}`
  const fallback = t('actionTypes.generic')
  if (orderNumber) {
    const withOrder = t(`${key}.withOrder`, { orderNumber, defaultValue: '' })
    if (withOrder) return withOrder
  }
  return t(`${key}.label`, { defaultValue: fallback })
}
