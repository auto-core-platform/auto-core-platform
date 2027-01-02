import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { useRoleTemplates, type RoleTemplate, type RoleTemplateKey } from '@/api/tenant-roles'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

function templateTexts(t: TFunction<'settings'>): Record<RoleTemplateKey, { name: string; audience: string }> {
  return {
    PARTS: { name: t('team.roles.templates.PARTS.name'), audience: t('team.roles.templates.PARTS.audience') },
    RECEPTION: { name: t('team.roles.templates.RECEPTION.name'), audience: t('team.roles.templates.RECEPTION.audience') },
    WORKSHOP_MANAGER: {
      name: t('team.roles.templates.WORKSHOP_MANAGER.name'),
      audience: t('team.roles.templates.WORKSHOP_MANAGER.audience'),
    },
    CAR_SALES: { name: t('team.roles.templates.CAR_SALES.name'), audience: t('team.roles.templates.CAR_SALES.audience') },
    VEHICLE_DISPOSITION: {
      name: t('team.roles.templates.VEHICLE_DISPOSITION.name'),
      audience: t('team.roles.templates.VEHICLE_DISPOSITION.audience'),
    },
    MANAGEMENT: { name: t('team.roles.templates.MANAGEMENT.name'), audience: t('team.roles.templates.MANAGEMENT.audience') },
  }
}

function Option({ checked, label, onSelect }: { checked: boolean; label: string; onSelect: () => void }) {
  return (
    <label className='flex min-h-11 items-center gap-2 text-sm'>
      <input type='radio' name='role-start' className='size-4 accent-primary' checked={checked} onChange={onSelect} />
      {label}
    </label>
  )
}

type Props = {
  selected: RoleTemplateKey | null
  onChoose: (template: (RoleTemplate & { name: string }) | null) => void
}

/** A new role starts empty or as a copy of a ready-made one. */
export function RoleTemplateChoice({ selected, onChoose }: Props) {
  const { t } = useTranslation('settings')
  const [fromTemplate, setFromTemplate] = React.useState(false)
  const templates = useRoleTemplates(fromTemplate)
  const texts = templateTexts(t)

  const choose = (key: string) => {
    const template = templates.data?.find((candidate) => candidate.key === key)
    if (template) onChoose({ ...template, name: texts[template.key].name })
  }

  return (
    <fieldset className='space-y-2'>
      <legend className='text-sm font-medium'>{t('team.roles.templates.start')}</legend>
      <div className='flex flex-wrap gap-x-6'>
        <Option
          checked={!fromTemplate}
          label={t('team.roles.templates.empty')}
          onSelect={() => {
            setFromTemplate(false)
            onChoose(null)
          }}
        />
        <Option checked={fromTemplate} label={t('team.roles.templates.fromTemplate')} onSelect={() => setFromTemplate(true)} />
      </div>
      {fromTemplate ? (
        <>
          <Select value={selected ?? ''} onValueChange={choose}>
            <SelectTrigger className='min-h-11' aria-label={t('team.roles.templates.select')}>
              <SelectValue placeholder={t('team.roles.templates.placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {(templates.data ?? []).map((template) => (
                <SelectItem key={template.key} value={template.key} className='min-h-11'>
                  {texts[template.key].name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selected ? <p className='text-sm text-muted-foreground'>{texts[selected].audience}</p> : null}
          {templates.isError ? (
            <div role='alert' className='flex flex-wrap items-center justify-between gap-2 text-sm text-destructive'>
              <span>{t('team.roles.templates.loadFailed')}</span>
              <Button
                type='button'
                variant='outline'
                className='min-h-11'
                data-action-exempt='ui-state'
                onClick={() => void templates.refetch()}
              >
                {t('team.retry')}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </fieldset>
  )
}
