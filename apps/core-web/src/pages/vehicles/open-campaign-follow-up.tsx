import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useVehicleNotices, type OpenNoticeContact, type VehicleNotice } from '@/api/vehicle-notices'
import { useAccess } from '@/access/use-access'
import { CustomerContactHintBadges } from '@/components/customers/CustomerContactHintBadges'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { createOpenCampaignsFollowUpAction } from '@/features/actions/vehicle-notice-actions'
import { FollowUpStandCell } from './gewaehrleistung-follow-up'
import type { OpenCampaignRow } from './open-campaign-planning'

const CONTACT_OPTIONS = ['all', 'NOT_CONTACTED', 'RESUBMISSION_DUE'] as const

export function ContactSelect({
  value,
  onChange,
}: {
  value: OpenNoticeContact | undefined
  onChange: (value: OpenNoticeContact | undefined) => void
}) {
  const { t } = useTranslation('vehicles')
  const label = (option: (typeof CONTACT_OPTIONS)[number]) => {
    if (option === 'NOT_CONTACTED') return t('openCampaigns.contact.NOT_CONTACTED')
    if (option === 'RESUBMISSION_DUE') return t('openCampaigns.contact.RESUBMISSION_DUE')
    return t('openCampaigns.contact.all')
  }
  return (
    <div className='space-y-1'>
      <label htmlFor='open-campaigns-contact' className='text-sm font-medium leading-none'>
        {t('openCampaigns.contact.label')}
      </label>
      <select
        data-list-filter
        id='open-campaigns-contact'
        value={value ?? 'all'}
        onChange={(event) =>
          onChange(event.target.value === 'all' ? undefined : (event.target.value as OpenNoticeContact))
        }
        className='flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base max-sm:min-h-11 md:text-sm'
      >
        {CONTACT_OPTIONS.map((option) => (
          <option key={option} value={option}>
            {label(option)}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * Latest contact of the case (result, when, who, note, resubmission); nothing before the first one. No status badge:
 * an agreed appointment or a decline does not close the recall, so it must not read "Erledigt".
 */
export function CampaignContactStand({ row }: { row: OpenCampaignRow }) {
  if (!row.follow_up) return null
  return (
    <div className='mt-1' data-testid='open-campaign-follow-up'>
      <FollowUpStandCell followUp={row.follow_up} workOrder={null} showBadge={false} />
    </div>
  )
}

export function CampaignFollowUpButton({
  row,
  onFollowUp,
}: {
  row: OpenCampaignRow
  onFollowUp: (row: OpenCampaignRow) => void
}) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const action = createOpenCampaignsFollowUpAction(t)
  if (!action.isAllowed(access)) return null
  return (
    <Button
      size='sm'
      variant='outline'
      className='min-h-11'
      data-action-id={action.id}
      onClick={() => void action.run(row, { onFollowUp })}
    >
      {action.label}
    </Button>
  )
}

const isActionNotice = (notice: VehicleNotice) => notice.type === 'CAMPAIGN' || notice.type === 'RECALL'

/** Checkboxes for the other open actions of the vehicle that the same call covered. */
function AlsoForNotices({
  notices,
  selected,
  onToggle,
}: {
  notices: VehicleNotice[]
  selected: string[]
  onToggle: (id: string) => void
}) {
  const { t } = useTranslation('vehicles')
  if (notices.length === 0) return null
  return (
    <fieldset>
      <legend className='text-sm font-medium'>{t('openCampaigns.contact.alsoFor')}</legend>
      {notices.map((notice) => (
        <label key={notice.id} className='flex min-h-11 items-center gap-3 text-sm'>
          <Checkbox checked={selected.includes(notice.id)} onCheckedChange={() => onToggle(notice.id)} />
          <span className='min-w-0 break-words'>{[notice.external_ref, notice.title].filter(Boolean).join(' · ')}</span>
        </label>
      ))}
    </fieldset>
  )
}

function CaseDialog({ row, onClose }: { row: OpenCampaignRow; onClose: () => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const open = useVehicleNotices(row.vehicle.id, 'OPEN')
  const others = (open.data?.data ?? []).filter((notice) => notice.id !== row.id && isActionNotice(notice))
  const toggle = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]))
  return (
    <FollowUpDialog
      subjectType='VEHICLE_NOTICE'
      subjectId={row.id}
      caseLabel={row.vehicle.plate || [row.vehicle.make, row.vehicle.model].join(' ')}
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      alsoSubjectIds={selected}
      summary={<CustomerContactHintBadges hint={row.customer_hint} />}
      extra={<AlsoForNotices notices={others} selected={selected} onToggle={toggle} />}
    />
  )
}

/** Follow-up dialog of the chosen row; nothing is rendered without one. */
export function CampaignFollowUpDialog({ row, onClose }: { row: OpenCampaignRow | null; onClose: () => void }) {
  return row ? <CaseDialog key={row.id} row={row} onClose={onClose} /> : null
}
