import { can, type Access, type PermissionId } from '@/access/access'
import type { MeSiteSetup } from '@/api/sites'

/** `company` and `site`: the tenant is not set up yet. `assign`: sites exist, but none is assigned to the user. */
export type NoSiteStep = 'company' | 'site' | 'assign'

const STEPS: Record<NoSiteStep, { permission: PermissionId; to: string }> = {
  company: { permission: 'legal_entity.create', to: '/settings/legal-entities' },
  site: { permission: 'site.create', to: '/settings/sites' },
  assign: { permission: 'site.membership.manage', to: '/settings/sites' },
}

function nextStep(setup: MeSiteSetup): NoSiteStep {
  if (setup.hasSite) return 'assign'
  return setup.hasLegalEntity ? 'site' : 'company'
}

/** `to` is null when the user may not take the next step and has to ask someone. */
export function resolveNoSiteEntry(setup: MeSiteSetup, access: Access): { step: NoSiteStep; to: string | null } {
  const step = nextStep(setup)
  const { permission, to } = STEPS[step]
  return { step, to: can(access, permission) ? to : null }
}
