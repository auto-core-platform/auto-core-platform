import { can, type Access, type PermissionId } from '@/access/access'
import type { AuthSession } from '@/api/auth-session'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { widgetTemplateKey } from '@/features/dashboard-widgets/default-widget-templates'
import type { DashboardWidget, DashboardWidgetTemplateKey } from '@/features/dashboard-widgets/types'

export type FinanceCardKind = 'overdueInvoices' | 'openInvoices' | 'billsDue' | 'bankLines' | 'dunningDue'

export type FinanceCard = { kind: FinanceCardKind; href: string }

type FinanceCardRule = FinanceCard & {
  permissions: readonly PermissionId[]
  /** The tenant switch the card's endpoint sits behind. */
  flag?: 'bankReconciliationEnabled' | 'dunningEnabled'
  /** The right of the widget's own source: without the card's permissions it keeps the plain widget. */
  plainWidgetPermission?: PermissionId
}

export const OVERDUE_RECEIVABLES_HREF = `${APP_ROUTE_PATHS.receivables}?overdueOnly=true`
export const BILLS_DUE_HREF = `${APP_ROUTE_PATHS.payables}?filter_due=pay_week`
export const BILLS_SKONTO_HREF = `${APP_ROUTE_PATHS.payables}?filter_due=skonto`

const FINANCE_CARD_RULES: Partial<Record<DashboardWidgetTemplateKey, FinanceCardRule>> = {
  invoicesOverdue: {
    kind: 'overdueInvoices',
    href: OVERDUE_RECEIVABLES_HREF,
    permissions: ['finance.receivables.read'],
    plainWidgetPermission: 'invoice.read',
  },
  invoicesOpen: {
    kind: 'openInvoices',
    href: APP_ROUTE_PATHS.receivables,
    permissions: ['finance.receivables.read'],
    plainWidgetPermission: 'invoice.read',
  },
  purchaseBillsDue: { kind: 'billsDue', href: BILLS_DUE_HREF, permissions: ['purchase.invoice.read'] },
  bankOpenLines: {
    kind: 'bankLines',
    href: APP_ROUTE_PATHS.bankReconciliation,
    permissions: ['bank_reconciliation.read'],
    flag: 'bankReconciliationEnabled',
  },
  dunningDue: {
    kind: 'dunningDue',
    href: OVERDUE_RECEIVABLES_HREF,
    permissions: ['finance.dunning.read', 'finance.receivables.read'],
    flag: 'dunningEnabled',
  },
}

function ruleFor(widget: DashboardWidget): FinanceCardRule | undefined {
  const templateKey = widgetTemplateKey(widget)
  return templateKey ? FINANCE_CARD_RULES[templateKey] : undefined
}

export function isFinanceWidget(widget: DashboardWidget): boolean {
  return ruleFor(widget) !== undefined
}

/**
 * The finance card a widget shows: `null` for a plain widget, `'hidden'` when the member may not read it (or the
 * module is off), so that no request is sent that the API would refuse. Nothing is allowed before `access` is ready.
 */
export function resolveFinanceCard(
  widget: DashboardWidget,
  access: Access,
  session: AuthSession | null | undefined,
): FinanceCard | 'hidden' | null {
  const rule = ruleFor(widget)
  if (!rule) return null
  const allowed = rule.permissions.every((permission) => can(access, permission)) && (!rule.flag || session?.[rule.flag] === true)
  if (allowed) return { kind: rule.kind, href: rule.href }
  return rule.plainWidgetPermission && can(access, rule.plainWidgetPermission) ? null : 'hidden'
}
