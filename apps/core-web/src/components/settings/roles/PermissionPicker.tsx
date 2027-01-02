import * as React from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { ALL_PERMISSION_IDS, areaName, groupByArea, permissionLabel, type PermissionGroup } from './permission-areas'
import { sensitiveCategoryName, sensitiveCategoryOf } from './sensitive-permissions'

type PickerProps = {
  selected: ReadonlySet<string>
  /** What the actor holds: nothing else can be granted (the API refuses it). */
  held: ReadonlySet<string>
  readOnly: boolean
  onToggle: (id: string, checked: boolean) => void
}

function PermissionRow({ id, selected, held, readOnly, onToggle }: PickerProps & { id: string }) {
  const { t, i18n } = useTranslation('settings')
  const inputId = React.useId()
  const checked = selected.has(id)
  const category = sensitiveCategoryOf(id)
  return (
    <li className='flex min-h-11 items-center gap-3'>
      <Checkbox
        id={inputId}
        checked={checked}
        disabled={readOnly || (!checked && !held.has(id))}
        onCheckedChange={(next) => onToggle(id, next === true)}
        aria-describedby={category ? `${inputId}-sensitive` : undefined}
      />
      <Label htmlFor={inputId} className='flex min-h-11 min-w-0 flex-1 items-center break-words font-normal'>
        {permissionLabel(id, i18n.language)}
      </Label>
      {category ? (
        <Badge id={`${inputId}-sensitive`} variant='outline' className='shrink-0 border-warning/60'>
          {sensitiveCategoryName(t, category)}
        </Badge>
      ) : null}
    </li>
  )
}

function AreaSection({
  group,
  open,
  onToggleOpen,
  ...picker
}: PickerProps & { group: PermissionGroup; open: boolean; onToggleOpen: () => void }) {
  const { t } = useTranslation('settings')
  const count = group.ids.filter((id) => picker.selected.has(id)).length
  const sensitive = group.ids.filter((id) => picker.selected.has(id) && sensitiveCategoryOf(id)).length
  const Icon = open ? ChevronDown : ChevronRight
  return (
    <section className='rounded-md border'>
      <button
        type='button'
        className='flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-medium'
        aria-expanded={open}
        onClick={onToggleOpen}
      >
        <Icon className='size-4 shrink-0' aria-hidden />
        <span className='min-w-0 flex-1'>{areaName(t, group.area)}</span>
        {!open && sensitive > 0 ? (
          <Badge variant='outline' className='shrink-0 border-warning/60'>
            {t('team.roles.sensitive.inArea', { count: sensitive })}
          </Badge>
        ) : null}
        <span className='tabular-nums text-muted-foreground'>{`${count}/${group.ids.length}`}</span>
      </button>
      {open ? (
        <ul className='border-t px-3'>
          {group.ids.map((id) => (
            <PermissionRow key={id} id={id} {...picker} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** The catalogue by area. Areas start closed, so only the opened rows are rendered. */
export function PermissionPicker(picker: PickerProps) {
  const { t, i18n } = useTranslation('settings')
  const [search, setSearch] = React.useState('')
  const [openAreas, setOpenAreas] = React.useState<ReadonlySet<string>>(new Set())
  const groups = groupByArea(ALL_PERMISSION_IDS, i18n.language, search)

  const toggleOpen = (area: string) =>
    setOpenAreas((current) => {
      const next = new Set(current)
      if (!next.delete(area)) next.add(area)
      return next
    })

  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-1'>
        <h3 className='text-sm font-medium'>{t('team.roles.editor.permissions')}</h3>
        <InfoHint label={t('team.roles.editor.permissionsInfoAria')}>{t('team.roles.editor.permissionsInfo')}</InfoHint>
      </div>
      <Input
        type='search'
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('team.roles.editor.permissionSearch')}
        aria-label={t('team.roles.editor.permissionSearch')}
      />
      {groups.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('team.roles.editor.noPermissionMatch')}</p>
      ) : null}
      {groups.map((group) => (
        <AreaSection
          key={group.area}
          group={group}
          open={Boolean(search.trim()) || openAreas.has(group.area)}
          onToggleOpen={() => toggleOpen(group.area)}
          {...picker}
        />
      ))}
    </div>
  )
}
