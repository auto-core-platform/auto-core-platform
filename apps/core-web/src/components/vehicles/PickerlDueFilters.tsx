import type { ColumnFiltersState } from '@tanstack/react-table'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type ContactedFilter = 'yes' | 'no' | 'older_than' | 'no_answer' | 'declined'

export const WINDOW_ALL = 'ALL'
const STATUS_ALL = 'ALL'
const CONTACTED_ALL = 'ALL'
const FOLLOW_UP_ALL = 'ALL'
const CONSENT_ALL = 'ALL'
export const DEFAULT_OLDER_THAN_DAYS = 14

function upsertFilter(
  current: ColumnFiltersState,
  id: string,
  value: string | null,
): ColumnFiltersState {
  const next = current.filter((filter) => filter.id !== id)
  if (value) next.push({ id, value })
  return next
}

type PickerlDueFiltersProps = {
  window?: 30 | 60 | 90
  status?: string
  contacted?: ContactedFilter
  contactedDays?: number
  followUp?: 'due'
  phoneConsent?: 'yes' | 'no'
  hidden?: boolean
  setColumnFilters: React.Dispatch<React.SetStateAction<ColumnFiltersState>>
  resetPage: () => void
}

export function PickerlDueFilters({
  window,
  status,
  contacted,
  contactedDays,
  followUp,
  phoneConsent,
  hidden = false,
  setColumnFilters,
  resetPage,
}: PickerlDueFiltersProps) {
  const { t, context } = useInspectionTranslation('vehicles')

  return (
    <div className="flex flex-wrap gap-3" data-list-filter>
      <Select
        value={window ? String(window) : WINDOW_ALL}
        onValueChange={(value) => {
          setColumnFilters((current) =>
            upsertFilter(current, 'window', value),
          )
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.windowAria')} className="w-[180px] max-sm:min-h-11">
          <SelectValue placeholder={t('pickerlDue.windowPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={WINDOW_ALL}>{t('pickerlDue.windowAll')}</SelectItem>
          <SelectItem value="30">{t('pickerlDue.windowDays', { count: 30 })}</SelectItem>
          <SelectItem value="60">{t('pickerlDue.windowDays', { count: 60 })}</SelectItem>
          <SelectItem value="90">{t('pickerlDue.windowDays', { count: 90 })}</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={status ?? STATUS_ALL}
        onValueChange={(value) => {
          setColumnFilters((current) =>
            upsertFilter(current, 'status', value === STATUS_ALL ? null : value),
          )
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.statusAria')} className="w-[180px] max-sm:min-h-11">
          <SelectValue placeholder={t('pickerlDue.statusPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={STATUS_ALL}>{t('pickerlDue.statusAll')}</SelectItem>
          <SelectItem value="OK">{t('pickerlDue.statusOk')}</SelectItem>
          <SelectItem value="DUE_SOON">{t('pickerlDue.statusDueSoon')}</SelectItem>
          {/* HU/AU has no grace period (AUT-4309). */}
          {context === 'huAu' ? null : <SelectItem value="IN_GRACE">{t('pickerlDue.statusInGrace')}</SelectItem>}
          <SelectItem value="OVERDUE">{t('pickerlDue.statusOverdue')}</SelectItem>
          <SelectItem value="UNKNOWN">{t('pickerlDue.statusUnknown')}</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={contacted ?? CONTACTED_ALL}
        onValueChange={(value) => {
          setColumnFilters((current) => {
            const withContacted = upsertFilter(
              current,
              'contacted',
              value === CONTACTED_ALL ? null : value,
            )
            return value === 'older_than'
              ? upsertFilter(
                  withContacted,
                  'contactedDays',
                  String(contactedDays ?? DEFAULT_OLDER_THAN_DAYS),
                )
              : upsertFilter(withContacted, 'contactedDays', null)
          })
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.contactedAria')} className="w-[200px] max-sm:min-h-11">
          <SelectValue placeholder={t('pickerlDue.contactedPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CONTACTED_ALL}>{t('pickerlDue.contactedAll')}</SelectItem>
          <SelectItem value="yes">{t('pickerlDue.contactedYes')}</SelectItem>
          <SelectItem value="no">{t('pickerlDue.contactedNo')}</SelectItem>
          <SelectItem value="older_than">{t('pickerlDue.contactedOlderThan')}</SelectItem>
          <SelectItem value="no_answer">{t('pickerlDue.contactedNoAnswer')}</SelectItem>
          <SelectItem value="declined">{t('pickerlDue.contactedDeclined')}</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={followUp ?? FOLLOW_UP_ALL}
        onValueChange={(value) => {
          setColumnFilters((current) =>
            upsertFilter(current, 'followUp', value === FOLLOW_UP_ALL ? null : value),
          )
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.followUpAria')} className="w-[200px] max-sm:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FOLLOW_UP_ALL}>{t('pickerlDue.followUpAll')}</SelectItem>
          <SelectItem value="due">{t('pickerlDue.followUpDue')}</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={phoneConsent ?? CONSENT_ALL}
        onValueChange={(value) => {
          setColumnFilters((current) =>
            upsertFilter(current, 'phoneConsent', value === CONSENT_ALL ? null : value),
          )
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.phoneConsentAria')} className="w-[180px] max-sm:min-h-11 max-sm:w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CONSENT_ALL}>{t('pickerlDue.phoneConsentAll')}</SelectItem>
          <SelectItem value="yes">{t('pickerlDue.phoneConsentYes')}</SelectItem>
          <SelectItem value="no">{t('pickerlDue.phoneConsentNo')}</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={hidden ? 'hidden' : 'active'}
        onValueChange={(value) => {
          setColumnFilters((current) => upsertFilter(current, 'hidden', value === 'hidden' ? 'only' : null))
          resetPage()
        }}
      >
        <SelectTrigger aria-label={t('pickerlDue.viewAria')} className="w-[180px] max-sm:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="active">{t('pickerlDue.viewActive')}</SelectItem>
          <SelectItem value="hidden">{t('pickerlDue.viewHidden')}</SelectItem>
        </SelectContent>
      </Select>

      {contacted === 'older_than' && (
        <Input
          type="number"
          min={1}
          aria-label={t('pickerlDue.contactedDaysAria')}
          className="w-[100px] max-sm:min-h-11"
          value={contactedDays ?? DEFAULT_OLDER_THAN_DAYS}
          onChange={(e) => {
            const val = Math.max(1, Number(e.target.value) || DEFAULT_OLDER_THAN_DAYS)
            setColumnFilters((current) => upsertFilter(current, 'contactedDays', String(val)))
            resetPage()
          }}
        />
      )}
    </div>
  )
}
