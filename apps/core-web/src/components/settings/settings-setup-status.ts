import type { AccountingProfileRecord, AdminSiteRecord, LegalEntityRecord } from '@/api/site-admin'

export type SetupStepId = 'legalEntity' | 'site' | 'team' | 'accounting'

export type SetupStep = { id: SetupStepId; done: boolean }

export type TileHint =
  | { kind: 'legalEntitiesIncomplete'; count: number; href: string }
  | { kind: 'sitesWithoutMembers'; count: number; href: string }
  | { kind: 'accountingInactive'; count: number; href: string }

export type SetupStatusInput = {
  entities: readonly LegalEntityRecord[] | undefined
  sites: readonly AdminSiteRecord[] | undefined
  /** One entry per active legal entity (same order); undefined while loading or on error. */
  profiles: readonly (AccountingProfileRecord | undefined)[]
}

export type SetupStatus = {
  steps: SetupStep[]
  hints: Partial<Record<'legal-entities' | 'sites' | 'finance', TileHint>>
}

export function isAccountingProfileActive(profile: AccountingProfileRecord): boolean {
  return profile.is_enabled && profile.export_missing_fields.length === 0
}

/** Derives setup steps and tile hints from data the settings tabs already load; sources that are not loaded yield no step. */
export function buildSetupStatus({ entities, sites, profiles }: SetupStatusInput): SetupStatus {
  const steps: SetupStep[] = []
  const hints: SetupStatus['hints'] = {}

  if (entities) {
    const active = entities.filter((entity) => entity.is_active)
    const incomplete = active.filter((entity) => !entity.seller_readiness.is_ready)
    steps.push({ id: 'legalEntity', done: active.length > 0 && incomplete.length === 0 })
    if (incomplete.length > 0) {
      hints['legal-entities'] = {
        kind: 'legalEntitiesIncomplete',
        count: incomplete.length,
        href: `/settings/legal-entities?entity=${encodeURIComponent(incomplete[0].id)}`,
      }
    }
    if (active.length > 0 && profiles.length === active.length && profiles.every(Boolean)) {
      const inactive = profiles.filter((profile) => profile && !isAccountingProfileActive(profile))
      steps.push({ id: 'accounting', done: inactive.length === 0 })
      if (inactive.length > 0) {
        hints.finance = {
          kind: 'accountingInactive',
          count: inactive.length,
          href: '/settings/finance?subtab=accounting-export',
        }
      }
    }
  }

  if (sites) {
    const active = sites.filter((site) => site.is_active)
    const empty = active.filter((site) => (site._count?.memberships ?? 0) === 0)
    steps.push({ id: 'site', done: active.length > 0 })
    steps.push({ id: 'team', done: active.length > 0 && empty.length === 0 })
    if (empty.length > 0) {
      hints.sites = { kind: 'sitesWithoutMembers', count: empty.length, href: '/settings/sites' }
    }
  }

  const order: SetupStepId[] = ['legalEntity', 'site', 'team', 'accounting']
  steps.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  return { steps, hints }
}
