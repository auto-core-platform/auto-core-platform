import type { TFunction } from 'i18next'
import { Download, Printer } from 'lucide-react'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { fetchLoanerDrivenBookings, getLoanerBookingCustomerLabel, type LoanerBooking } from '@/api/loaner-vehicles'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** The "who had the car" page: the chosen vehicle, and whether an answer is on screen. */
export type LoanerHistoryActionRecord = {
  vehicleId: string | null
  hasAnswer: boolean
}

/** Marks the answer on the page. Cmd+K offers "print" by the same rule as the page button: an answer is on screen. */
export const WHO_HAD_ANSWER_ATTRIBUTE = 'data-who-had-answer'

export function isWhoHadAnswerShown(): boolean {
  return document.querySelector(`[${WHO_HAD_ANSWER_ATTRIBUTE}]`) !== null
}

export type LoanerHistoryActionDefinition = EntityActionDefinition<LoanerHistoryActionRecord, unknown>

/** One row per loan, newest first, with planned and real times. */
export function buildLoanerHistoryCsv(bookings: LoanerBooking[], t: TFunction<'workshop'>): string {
  const header = [
    t('loaner.whoHad.csv.plate'),
    t('loaner.whoHad.csv.customer'),
    t('loaner.whoHad.csv.plannedFrom'),
    t('loaner.whoHad.csv.plannedTo'),
    t('loaner.whoHad.csv.handedOver'),
    t('loaner.whoHad.csv.returned'),
    t('loaner.whoHad.csv.odometerOut'),
    t('loaner.whoHad.csv.odometerIn'),
    t('loaner.whoHad.csv.order'),
  ]
  const time = (value: string | null | undefined) => (value ? formatDateTime(value) : '')
  return serializeCsv([
    header,
    ...bookings.map((booking) => [
      booking.loanerVehicle?.vehicle?.plate,
      getLoanerBookingCustomerLabel(booking),
      time(booking.plannedFrom),
      time(booking.plannedTo),
      time(booking.handedOverAt),
      time(booking.returnedAt),
      booking.odometerOut,
      booking.odometerIn,
      booking.workshopOrder?.orderNumber,
    ]),
  ])
}

async function exportLoanerHistory(vehicleId: string, t: TFunction<'workshop'>) {
  try {
    const { data } = await fetchLoanerDrivenBookings(vehicleId)
    if (data.length === 0) {
      toast.info(t('loaner.whoHad.noHistory'))
      return
    }
    const plate = data[0]?.loanerVehicle?.vehicle?.plate ?? vehicleId
    downloadCsv(buildLoanerHistoryCsv(data, t), `${t('loaner.whoHad.csv.fileName')}-${plate.replace(/\W+/g, '-')}.csv`)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, t('loaner.whoHad.exportFailed')))
  }
}

/** Print the answer and export the vehicle's loan history (AUT-3984). */
export function createLoanerHistoryActions(t: TFunction<'workshop'>): LoanerHistoryActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.loanerHistoryPrint,
      kind: 'run',
      label: t('registryActions.loanerHistoryPrint'),
      icon: Printer,
      isAllowed: (access) => can(access, 'loaner.booking.read'),
      isEnabled: (record) => record.hasAnswer,
      run: () => window.print(),
    },
    {
      id: ENTITY_ACTION_IDS.loanerHistoryExport,
      kind: 'run',
      label: t('registryActions.loanerHistoryExport'),
      icon: Download,
      isAllowed: (access) => can(access, 'loaner.booking.read'),
      isEnabled: (record) => record.vehicleId !== null,
      run: (record) => {
        if (record.vehicleId) return exportLoanerHistory(record.vehicleId, t)
      },
    },
  ]
}
