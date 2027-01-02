import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { TenantRole } from '@/api/tenant-roles'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { localeCompareDisplay, normalizeForSearch } from '@/lib/format'

import { RoleEditorSheet } from './RoleEditorSheet'
import { roleName } from './role-name'

type Sort = 'name' | 'members'

function visibleRoles(roles: readonly TenantRole[], search: string, sort: Sort) {
  const term = normalizeForSearch(search.trim())
  return roles
    .filter((role) => normalizeForSearch(roleName(role)).includes(term))
    .sort(
      (a, b) =>
        (sort === 'members' ? b.memberCount - a.memberCount : 0) ||
        localeCompareDisplay(roleName(a), roleName(b)),
    )
}

function RoleRow({ role, onOpen }: { role: TenantRole; onOpen: () => void }) {
  const { t } = useTranslation('settings')
  return (
    <li>
      <button type='button' className='flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50' onClick={onOpen}>
        <span className='min-w-0 flex-1 break-words text-sm font-medium'>{roleName(role)}</span>
        {role.systemKey ? <Badge variant='secondary'>{t('team.roles.protected')}</Badge> : null}
        <span className='shrink-0 text-sm text-muted-foreground'>
          {t('team.roles.memberCount', { count: role.memberCount })}
        </span>
      </button>
    </li>
  )
}

/** The roles of the tenant: search, sort, create, edit. */
export function RolesPanel({
  roles,
  error,
  onRetry,
}: {
  roles: readonly TenantRole[] | undefined
  error: unknown
  onRetry: () => void
}) {
  const { t } = useTranslation('settings')
  const [search, setSearch] = React.useState('')
  const [sort, setSort] = React.useState<Sort>('name')
  const [editor, setEditor] = React.useState<{ open: boolean; role: TenantRole | null }>({ open: false, role: null })
  const shown = visibleRoles(roles ?? [], search, sort)

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          type='search'
          className='min-h-11 min-w-0 basis-full sm:basis-0 sm:flex-1'
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('team.roles.search')}
          aria-label={t('team.roles.search')}
        />
        <Select value={sort} onValueChange={(next) => setSort(next as Sort)}>
          <SelectTrigger className='min-h-11 flex-1 sm:w-40 sm:flex-none' aria-label={t('team.roles.sort.label')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='name'>{t('team.roles.sort.name')}</SelectItem>
            <SelectItem value='members'>{t('team.roles.sort.members')}</SelectItem>
          </SelectContent>
        </Select>
        <Button className='min-h-11' onClick={() => setEditor({ open: true, role: null })}>
          {t('team.roles.create')}
        </Button>
      </div>

      {error ? (
        <div role='alert' className='flex items-center justify-between gap-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive'>
          <span>{getErrorMessage(error, t('team.roles.loadFailed'))}</span>
          <Button variant='outline' className='min-h-11' onClick={onRetry}>
            {t('team.retry')}
          </Button>
        </div>
      ) : null}
      {roles && shown.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('team.roles.empty')}</p>
      ) : null}
      {shown.length > 0 ? (
        <ul aria-label={t('team.roles.tab')} className='divide-y rounded-md border'>
          {shown.map((role) => (
            <RoleRow key={role.id} role={role} onOpen={() => setEditor({ open: true, role })} />
          ))}
        </ul>
      ) : null}

      <RoleEditorSheet
        open={editor.open}
        role={editor.role}
        onClose={() => setEditor((current) => ({ ...current, open: false }))}
      />
    </div>
  )
}
