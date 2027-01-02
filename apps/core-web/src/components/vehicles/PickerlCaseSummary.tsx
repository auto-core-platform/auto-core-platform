import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { DueCaseSummary } from '@/components/follow-up/DueCaseSummary'
import { formatIsoDateOnly } from '@/lib/format/display'
import type { PickerlDueRow } from './pickerl-due-columns'

export function PickerlCaseSummary({ row }: { row: PickerlDueRow }) {
  const { t } = useInspectionTranslation('vehicles')
  return (
    <DueCaseSummary
      customer={row.customer}
      contactPerson={row.contactPerson}
      phone={row.phone}
      furtherPhones={row.furtherPhones}
      phoneConsentAllowed={row.phoneConsentAllowed}
      phoneContact={row.phoneContact}
      doNotContact={row.customerHint?.do_not_contact}
      vehicle={`${row.plate} · ${row.vehicle}`}
      deadlines={[
        { label: t('pickerlDue.columns.dueMonth'), value: row.dueMonth },
        ...(row.huAu
          ? []
          : [{
              label: t('pickerlDue.columns.graceEnd'),
              value: row.latestValidUntil ? formatIsoDateOnly(row.latestValidUntil) : t('shared.emDash'),
            }]),
      ]}
    />
  )
}
