import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { translateEnum } from '@/lib/i18n/enum-labels'
import type { ResolveVehicleNoticeDto } from '@/api/vehicle-notices'
import { Textarea } from '@/components/ui/textarea'

export type NoticeResolutionReason = NonNullable<ResolveVehicleNoticeDto['resolution_reason']>

export const NOTICE_RESOLUTION_REASONS: readonly NoticeResolutionReason[] = [
  'OTHER_DEALER',
  'VEHICLE_SOLD',
  'NOT_AFFECTED',
  'CUSTOMER_DECLINED',
  'OTHER',
]

export const NOTICE_RESOLUTION_NOTE_MAX = 500

export type ResolutionFieldsValue = {
  reason: NoticeResolutionReason | ''
  note: string
}

/** Mandatory reason (list) and optional note for a notice closed without a workshop order. */
export function NoticeResolutionFields({
  value,
  onChange,
}: {
  value: ResolutionFieldsValue
  onChange: (next: ResolutionFieldsValue) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='notice-resolve-reason'>{t('notices.resolveDialog.reason')}</Label>
        <Select
          value={value.reason}
          onValueChange={(reason) => onChange({ ...value, reason: reason as NoticeResolutionReason })}
        >
          <SelectTrigger id='notice-resolve-reason' className='min-h-11'>
            <SelectValue placeholder={t('notices.resolveDialog.reasonPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {NOTICE_RESOLUTION_REASONS.map((reason) => (
              <SelectItem key={reason} value={reason}>
                {translateEnum('vehicleNoticeResolutionReason', reason)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='space-y-2'>
        <Label htmlFor='notice-resolve-note'>{t('notices.resolveDialog.note')}</Label>
        <Textarea
          id='notice-resolve-note'
          maxLength={NOTICE_RESOLUTION_NOTE_MAX}
          className='flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm'
          value={value.note}
          onChange={(event) => onChange({ ...value, note: event.target.value })}
        />
      </div>
    </>
  )
}
