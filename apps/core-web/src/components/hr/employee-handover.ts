import type { components } from '@/api/generated/openapi'
import type { EmployeeOpenOrders } from '@/api/employees'

export type SiteHandover = components['schemas']['EmployeeSiteHandoverDto']

/** One mechanic id or `null` for all open orders, or one entry per site of the orders. */
export type Handover = string | null | SiteHandover[]

export const UNASSIGN = '__UNASSIGN__'

export type HandoverGroup = {
  key: string
  /** `null`: orders without a site. */
  siteId: string | null
  siteName: string | null
  /** Mechanics who work at the site; `null`: no restriction. */
  mechanicIds: string[] | null
  count: number
}

/** One group while the orders are at one site, otherwise one per site (plus orders without a site). */
export function handoverGroups(data: EmployeeOpenOrders | undefined): HandoverGroup[] {
  const orders = data?.orders ?? []
  const sites = data?.sites ?? []
  if (sites.length <= 1) {
    const mechanicIds = sites[0]?.mechanicIds ?? null
    return [{ key: 'all', siteId: null, siteName: null, mechanicIds, count: orders.length }]
  }
  const groups: HandoverGroup[] = sites.map((site) => ({
    key: site.siteId,
    siteId: site.siteId,
    siteName: site.name,
    mechanicIds: site.mechanicIds,
    count: orders.filter((order) => order.siteId === site.siteId).length,
  }))
  const withoutSite = orders.filter((order) => order.siteId === null).length
  if (withoutSite > 0) {
    groups.push({ key: 'none', siteId: null, siteName: null, mechanicIds: null, count: withoutSite })
  }
  return groups
}

export function handoverValue(groups: HandoverGroup[], targets: Record<string, string>): Handover {
  const target = (group: HandoverGroup) => {
    const value = targets[group.key]
    return value && value !== UNASSIGN ? value : null
  }
  if (groups.length === 1) return target(groups[0])
  return groups.map((group) => ({ siteId: group.siteId, mechanicId: target(group) }))
}

export function handoverFields(handover: Handover | undefined) {
  if (handover === undefined) return {}
  return Array.isArray(handover) ? { reassignOpenOrdersBySite: handover } : { reassignOpenOrdersTo: handover }
}

export function restoreFields(orderIds: string[], handover: Handover | undefined) {
  if (orderIds.length === 0) return {}
  return {
    restoreOrderIds: orderIds,
    ...(Array.isArray(handover) ? { restoreFromBySite: handover } : { restoreFromMechanicId: handover ?? null }),
  }
}
