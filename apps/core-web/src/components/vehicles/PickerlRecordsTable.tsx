import { formatIsoDateOnly } from '@/lib/format/display'
import { useTranslation } from 'react-i18next'
import type { VehicleInspectionRecord } from '@/api/vehicle-inspection-records'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { TableSkeleton } from '@/components/ui/skeleton-presets'

/** Imported records are evidence: the record table offers no edit or delete for them. */
function PickerlSourceLabel({ source }: { source: string }) {
  const { t } = useTranslation('vehicles')
  if (source === 'EBV_IMPORTED') {
    return <>{t('pickerlSection.sourceEbv')}</>
  }
  if (source === 'LEGACY_IMPORT') {
    return <>{t('pickerlSection.sourceLegacy')}</>
  }
  return <>{t('pickerlSection.sourceManual')}</>
}

export function PickerlRecordsTable({
  records,
  isLoading,
  emDash,
}: {
  records: VehicleInspectionRecord[]
  isLoading: boolean
  emDash: string
}) {
  const { t } = useTranslation('vehicles')
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('pickerlSection.columns.inspected')}</TableHead>
          <TableHead>{t('pickerlSection.columns.sticker')}</TableHead>
          <TableHead>{t('pickerlSection.columns.source')}</TableHead>
          <TableHead>{t('pickerlSection.columns.station')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {isLoading ? (
          <TableSkeleton cols={4} rows={3} />
        ) : (
          records.map((record) => (
            <TableRow key={record.id}>
              <TableCell>{formatIsoDateOnly(String(record.inspected_on))}</TableCell>
              <TableCell>
                {String(record.plaketten_valid_until_month).padStart(2, '0')}/
                {record.plaketten_valid_until_year}
              </TableCell>
              <TableCell>
                <PickerlSourceLabel source={record.source} />
              </TableCell>
              <TableCell>{record.station_name ?? emDash}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  )
}
