import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { useMemberRolesPreview, type TenantRole } from '@/api/tenant-roles'
import type { TenantMember } from '@/api/tenant-members'
import { useAccess } from '@/access/use-access'
import { isOwnerMember } from '@/access/team-member-access'
import { useAssignableSites } from '@/components/settings/use-assignable-sites'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { normalizeForSearch } from '@/lib/format'

import { ConflictHint } from './ConflictHint'
import {
  hasAllSites,
  hasRole,
  hasSite,
  holdsUngrantable,
  isGrantable,
  lacksSystemRole,
  previewAssignments,
  saveAssignments,
  toggleRole,
  toggleSite,
  type Selection,
} from './member-role-draft'
import { PermissionComparison } from './PermissionComparison'
import { roleName } from './role-name'
import { useMemberRoleDraft } from './use-member-role-draft'

type Site = { id: string; name: string }

type Draft = ReturnType<typeof useMemberRoleDraft>

/** A longer role list gets a search; ticked roles stay visible whatever is searched. */
const SEARCH_FROM = 10

function rolesShown(roles: readonly TenantRole[], search: string, selection: Selection) {
  const term = normalizeForSearch(search.trim())
  if (!term) return roles
  return roles.filter((role) => hasRole(selection, role.id) || normalizeForSearch(roleName(role)).includes(term))
}

function CheckRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  const id = React.useId()
  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className='flex min-h-11 min-w-0 flex-1 items-center break-words'>
        {label}
      </Label>
    </div>
  )
}

/** "All sites" or single sites for one assigned role; not shown with only one site. */
function SiteChoice({
  role,
  sites,
  selection,
  disabled,
  grantable,
  change,
}: {
  role: TenantRole
  sites: readonly Site[]
  selection: Selection
  disabled: boolean
  grantable: boolean
  change: Draft['change']
}) {
  const { t } = useTranslation('settings')
  const set = (siteId: string | null) => (checked: boolean) =>
    change((current) => toggleSite(current, role.id, siteId, checked))
  return (
    <fieldset className='ml-7' aria-label={t('team.roles.member.sitesOf', { role: roleName(role) })}>
      <CheckRow
        label={t('team.roles.member.allSites')}
        checked={hasAllSites(selection, role.id)}
        disabled={disabled || !grantable}
        onChange={set(null)}
      />
      {sites.map((site) => (
        <CheckRow
          key={site.id}
          label={site.name}
          checked={hasSite(selection, role.id, site.id)}
          disabled={disabled || (!grantable && !hasSite(selection, role.id, site.id))}
          onChange={set(site.id)}
        />
      ))}
    </fieldset>
  )
}

/** Assigned sites that are no longer active stay listed, so they can be seen and removed. */
function sitesWithAssigned(active: readonly Site[], selection: Selection, inactive: string): Site[] {
  const known = new Set(active.map((site) => site.id))
  const missing = previewAssignments(selection).flatMap(({ siteId }) =>
    siteId && !known.has(siteId) ? [siteId] : [],
  )
  return [...active, ...[...new Set(missing)].map((id) => ({ id, name: inactive }))]
}

function saveBlocker(
  t: TFunction<'settings'>,
  draft: Draft,
  selection: Selection,
  roles: readonly TenantRole[],
  held: ReadonlySet<string>,
  isOwner: boolean,
): string | null {
  if (draft.conflict) return t('team.roles.blocked.conflict')
  if (!draft.dirty) return t('team.roles.blocked.unchanged')
  if (holdsUngrantable(selection, roles, held)) return t('team.roles.blocked.roleNotHeld')
  if (lacksSystemRole(selection, roles, isOwner)) return t('team.roles.blocked.needsSystemRole')
  return null
}

function Comparison({
  memberId,
  selection,
  roles,
  sites,
}: {
  memberId: string
  selection: Selection
  roles: readonly TenantRole[]
  sites: readonly Site[]
}) {
  const { t } = useTranslation('settings')
  // The versions that Save will send: a changed role asks for a new comparison.
  const preview = useMemberRolesPreview(
    memberId,
    previewAssignments(selection),
    true,
    saveAssignments(selection, roles).map((entry) => entry.expectedRoleVersion),
  )
  if (preview.error) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {getErrorMessage(preview.error, t('team.roles.member.previewFailed'))}
      </p>
    )
  }
  if (!preview.data) return <p className='text-sm text-muted-foreground'>{t('team.roles.loading')}</p>
  return (
    <PermissionComparison
      preview={preview.data}
      siteName={(id) => sites.find((site) => site.id === id)?.name ?? t('team.roles.member.inactiveSite')}
    />
  )
}

/** The roles of one member: several, each for all sites or single ones, saved explicitly. */
export function MemberRolesSection({
  member,
  roles,
  locked,
  onSaved,
  onDirtyChange,
}: {
  member: TenantMember
  roles: readonly TenantRole[]
  locked: boolean
  onSaved: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useTranslation('settings')
  const { permissions: held } = useAccess()
  const { sites: activeSites } = useAssignableSites()
  const draft = useMemberRoleDraft(member.id, roles, onSaved)
  const [search, setSearch] = React.useState('')
  const { selection, dirty } = draft

  React.useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  if (draft.error && !selection) {
    return (
      <div role='alert' className='space-y-2 text-sm text-destructive'>
        <p>{getErrorMessage(draft.error, t('team.roles.loadFailed'))}</p>
        <Button variant='outline' className='min-h-11' onClick={draft.retry}>
          {t('team.retry')}
        </Button>
      </div>
    )
  }
  if (!selection) return <p className='text-sm text-muted-foreground'>{t('team.roles.loading')}</p>

  const disabled = locked || draft.saving || draft.reloading
  const sites = sitesWithAssigned(activeSites, selection, t('team.roles.member.inactiveSite'))
  const reason = saveBlocker(t, draft, selection, roles, held, isOwnerMember(member))

  return (
    <div className='space-y-3'>
      <div className='flex items-center gap-1'>
        <h3 className='text-sm font-medium'>{t('team.roles.tab')}</h3>
        <InfoHint label={t('team.roles.member.infoAria')}>{t('team.roles.member.info')}</InfoHint>
      </div>
      {draft.conflict ? <ConflictHint onReload={() => void draft.reload()} isReloading={draft.reloading} /> : null}
      {roles.length > SEARCH_FROM ? (
        <Input
          type='search'
          className='min-h-11'
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('team.roles.search')}
          aria-label={t('team.roles.search')}
        />
      ) : null}
      <ul className='space-y-1'>
        {rolesShown(roles, search, selection).map((role) => {
          const checked = hasRole(selection, role.id)
          const grantable = isGrantable(role, held)
          return (
            <li key={role.id}>
              <CheckRow
                label={roleName(role)}
                checked={checked}
                disabled={disabled || (!checked && !grantable)}
                onChange={(next) => draft.change((current) => toggleRole(current, role.id, next))}
              />
              {checked && sites.length > 1 ? (
                <SiteChoice
                  role={role}
                  sites={sites}
                  selection={selection}
                  disabled={disabled}
                  grantable={grantable}
                  change={draft.change}
                />
              ) : null}
            </li>
          )
        })}
      </ul>
      <Comparison memberId={member.id} selection={selection} roles={roles} sites={sites} />
      {locked ? null : (
        <div className='flex flex-col items-end gap-1'>
          <Button
            className='min-h-11'
            disabled={disabled || Boolean(reason)}
            aria-describedby={reason ? 'member-roles-reason' : undefined}
            onClick={() => void draft.save()}
          >
            {t('team.roles.member.save')}
          </Button>
          <DisabledReason id='member-roles-reason' reason={reason} />
        </div>
      )}
    </div>
  )
}
