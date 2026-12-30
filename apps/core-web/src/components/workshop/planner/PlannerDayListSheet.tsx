import { useTranslation } from 'react-i18next'
import { formatDayListTime, type PlannerDayListRow } from '@/features/workshop/planner/planner-day-list'
import type { PlannerAwayDay } from '@/features/workshop/planner/planner-away'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'

const CELL = 'border border-foreground px-2 py-1 text-left align-top'

const COLUMNS = ['time', 'bay', 'plate', 'vehicle', 'customer', 'concern', 'mechanic', 'pickup'] as const

/** A car on the floor without a slot has a synthetic window; an overdue one keeps its planned times. */
function DayListTime({ row, date, timezone }: { row: PlannerDayListRow; date: string; timezone: string }) {
  const { t } = useTranslation('workshop')
  if (row.floor === 'inShop') return t('planner.dayList.inShop')
  const slot = `${formatDayListTime(row.startIso, date, timezone)}–${formatDayListTime(row.endIso, date, timezone)}`
  return row.floor === 'overdue' ? `${slot} · ${t('planner.dayList.overdue')}` : slot
}

function DayListRow({ row, date, timezone }: { row: PlannerDayListRow; date: string; timezone: string }) {
  const { t } = useTranslation('workshop')
  const emDash = t('planner.dayList.emDash')
  return (
    <tr>
      <td className={`${CELL} font-semibold`}>
        <DayListTime row={row} date={date} timezone={timezone} />
      </td>
      <td className={CELL}>{row.bayName ?? emDash}</td>
      <td className={`${CELL} font-semibold whitespace-nowrap`}>{row.plate ?? emDash}</td>
      <td className={CELL}>{row.vehicle ?? emDash}</td>
      <td className={CELL}>{row.customer ?? emDash}</td>
      <td className={`${CELL} break-words`}>{row.concern ?? emDash}</td>
      <td className={CELL}>{row.mechanic ?? emDash}</td>
      <td className={CELL}>{row.pickupIso ? formatDayListTime(row.pickupIso, date, timezone) : emDash}</td>
    </tr>
  )
}

function AbsentLine({ awayDay }: { awayDay: PlannerAwayDay | undefined }) {
  const { t } = useTranslation('workshop')
  const names = (awayDay?.entries ?? []).map((entry) =>
    entry.dayPart === 'MORNING' || entry.dayPart === 'AFTERNOON'
      ? `${entry.name} (${t(`dayPart.${entry.dayPart}`)})`
      : entry.name,
  )
  return <p>{t('planner.dayList.absent', { names: names.join(', ') || t('planner.dayList.nobody') })}</p>
}

type PlannerDayListSheetProps = {
  rows: PlannerDayListRow[]
  date: string
  timezone: string
  siteName: string | undefined
  awayDay: PlannerAwayDay | undefined
}

/** The day list on paper: black lines and text only, so that it reads in black and white. */
export function PlannerDayListSheet({ rows, date, timezone, siteName, awayDay }: PlannerDayListSheetProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">
        {[t('planner.dayList.title'), siteName, formatDateLabel(date, timezone)].filter(Boolean).join(' · ')}
      </h1>
      <AbsentLine awayDay={awayDay} />
      {rows.length === 0 ? (
        <p>{t('planner.dayList.empty')}</p>
      ) : (
        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[48rem] border-collapse text-sm print:min-w-0 print:text-[9pt]">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column} scope="col" className={CELL}>
                    {t(`planner.dayList.columns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <DayListRow key={row.orderId} row={row} date={date} timezone={timezone} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
