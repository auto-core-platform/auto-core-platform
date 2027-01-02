import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { MemberRolesPreview, PermissionSet } from '@/api/tenant-roles'

import { areaName, groupByArea, permissionLabel } from './permission-areas'

/** Added (+), removed (−) or unchanged, for one area-sorted list. */
function ChangeList({ before, after, showAll }: { before: readonly string[]; after: readonly string[]; showAll: boolean }) {
  const { t, i18n } = useTranslation('settings')
  const had = new Set(before)
  const has = new Set(after)
  const ids = [...new Set([...before, ...after])].filter((id) => showAll || had.has(id) !== has.has(id))
  return (
    <>
      {groupByArea(ids, i18n.language).map((group) => (
        <div key={group.area}>
          <p className='text-xs font-medium text-muted-foreground'>{areaName(t, group.area)}</p>
          <ul className='text-sm'>
            {group.ids.map((id) => {
              if (!had.has(id)) {
                return (
                  <li key={id} className='font-medium'>
                    + {permissionLabel(id, i18n.language)}
                  </li>
                )
              }
              return has.has(id) ? (
                <li key={id}>{permissionLabel(id, i18n.language)}</li>
              ) : (
                <li key={id} className='text-muted-foreground line-through'>
                  − {permissionLabel(id, i18n.language)}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </>
  )
}

const atSite = (set: PermissionSet, siteId: string) => set.sites.find((s) => s.siteId === siteId)?.permissionIds ?? []

/** What the member may do in total, now and with the draft (AUT-871). */
export function PermissionComparison({
  preview,
  siteName,
}: {
  preview: MemberRolesPreview
  siteName: (siteId: string) => string
}) {
  const { t } = useTranslation('settings')
  const [showAll, setShowAll] = React.useState(false)
  const { before, after } = preview
  const siteIds = [...new Set([...before.sites, ...after.sites].map((s) => s.siteId))]

  return (
    <div className='space-y-2 rounded-md border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-sm font-medium'>
          {t('team.roles.member.rights', { before: before.permissionIds.length, after: after.permissionIds.length })}
        </p>
        <button
          type='button'
          className='min-h-11 text-sm underline underline-offset-2'
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? t('team.roles.member.showChanges') : t('team.roles.member.showAll')}
        </button>
      </div>
      <div className='max-h-72 space-y-2 overflow-y-auto' data-testid='member-rights'>
        <ChangeList before={before.permissionIds} after={after.permissionIds} showAll={showAll} />
        {siteIds.map((siteId) => (
          <div key={siteId} className='space-y-1 border-t pt-2'>
            <p className='text-sm font-medium'>{t('team.roles.member.atSite', { site: siteName(siteId) })}</p>
            <ChangeList before={atSite(before, siteId)} after={atSite(after, siteId)} showAll={showAll} />
          </div>
        ))}
      </div>
    </div>
  )
}
