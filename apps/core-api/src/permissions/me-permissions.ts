import { createHash } from 'node:crypto';
import {
  PERMISSION_CATALOGUE_VERSION,
  type PermissionId,
} from './permission-catalogue.js';
import type {
  UiProfile,
  MePermissionsResponseDto,
} from './me-permissions.dto.js';
import type { EffectiveAccess } from './permission-resolver.js';
import { siteBoundPermissions } from './site-bound-operations.js';

/** The session's active site and the member's access per site with an assignment of its own (AUT-4917). */
export type SiteAnswer = {
  siteId: string | null;
  siteAccess: ReadonlyMap<string, EffectiveAccess>;
};

const NO_SITE: SiteAnswer = { siteId: null, siteAccess: new Map() };

/** Presentation only: the mechanic shell applies when every role is a mechanic profile; no role means no access. */
export function uiProfileOf(access: EffectiveAccess): UiProfile {
  if (!access.role && access.permissions.size === 0) {
    return 'NONE';
  }
  return access.role === 'TECH' ? 'MECHANIC' : 'STANDARD';
}

/**
 * Opaque version of the member's authorization: the catalogue version, the member's `authorization_version`,
 * flags and assigned role versions, and the permissions themselves (a member grant changes only those).
 */
export function permissionsVersionOf(
  access: EffectiveAccess,
  permissions: readonly PermissionId[],
  siteScope?: string | null,
): string {
  const { fence } = access;
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        PERMISSION_CATALOGUE_VERSION,
        fence?.authorizationVersion ?? null,
        fence?.isOwner ?? null,
        fence?.isDemo ?? null,
        fence?.roleVersions ?? null,
        access.role,
        permissions,
        // Only members with a site assignment: everyone else keeps one version across sites.
        ...(siteScope === undefined ? [] : [siteScope]),
      ]),
    )
    .digest('hex')
    .slice(0, 16);
  return `p${PERMISSION_CATALOGUE_VERSION}-${digest}`;
}

/** The profile at the active site; a member whose roles are all at other sites keeps the full shell. */
function profileAtSite(
  access: EffectiveAccess,
  { siteId, siteAccess }: SiteAnswer,
): UiProfile {
  const profile = uiProfileOf(
    (siteId ? siteAccess.get(siteId) : undefined) ?? access,
  );
  return profile === 'NONE' && siteAccess.size > 0 ? 'STANDARD' : profile;
}

/**
 * The answer holds at `siteId`: the permissions of the assignments without a site, plus those the site's own
 * assignments add on site-aware operations.
 */
export function buildMePermissions(
  access: EffectiveAccess,
  principal: { tenantId: string; userId: string },
  site: SiteAnswer = NO_SITE,
): MePermissionsResponseDto {
  const atSite = site.siteId ? site.siteAccess.get(site.siteId) : undefined;
  const addable = atSite ? siteBoundPermissions() : null;
  const added = atSite
    ? [...atSite.permissions].filter((id) => addable?.has(id))
    : [];
  const permissions = [...new Set([...access.permissions, ...added])].sort();
  return {
    tenantId: principal.tenantId,
    memberId: principal.userId,
    siteId: site.siteId,
    permissions,
    uiProfile: profileAtSite(access, site),
    permissionsVersion: permissionsVersionOf(
      access,
      permissions,
      site.siteAccess.size > 0 ? site.siteId : undefined,
    ),
  };
}
