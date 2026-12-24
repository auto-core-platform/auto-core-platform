import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { fetchVehicleMarginVatCorrections, type VehicleMarginVatCorrectionRow } from '@/api/vehicle-stock'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { formatDate } from '@/lib/format'

type Translate = TFunction<'vehicleStock'>

const amount = (value: string | null) => value?.replace('.', ',') ?? ''

export function serializeVatCorrectionsCsv(rows: VehicleMarginVatCorrectionRow[], t: Translate): string {
  const header = [
    t('reports.csvVat.invoice'),
    t('reports.csvVat.date'),
    t('reports.csvVat.salePriceEur'),
    t('reports.csvVat.purchasePriceEur'),
    t('reports.csvVat.taxOldEur'),
    t('reports.csvVat.taxNewEur'),
    t('reports.csvVat.differenceEur'),
    t('reports.csvVat.exported'),
  ]
  const body = rows.map((row) => [
    row.invoice_number ?? '',
    formatDate(row.invoice_date),
    amount(row.sale_price),
    amount(row.purchase_price),
    amount(row.tax_old),
    amount(row.tax_new),
    amount(row.difference),
    row.exported ? t('reports.csvVat.yes') : t('reports.csvVat.no'),
  ])
  return serializeCsv([header, ...body])
}

/** Downloads the sales whose stored margin VAT is wrong (AUT-3568); says so when there are none. */
export async function exportVatCorrectionsCsv(t: Translate) {
  try {
    const rows = await fetchVehicleMarginVatCorrections()
    if (rows.length === 0) {
      toast.info(t('reports.vatCorrectionsEmpty'))
      return
    }
    downloadCsv(serializeVatCorrectionsCsv(rows, t), t('reports.csvVatFilename'))
  } catch {
    toast.error(t('reports.exportFailed'))
  }
}
