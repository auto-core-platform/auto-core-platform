import { useTranslation } from 'react-i18next'

/** AUT-4555: the calculator's warnings, visible in the preview and at the position. */
export function VehicleSaleNovaWarnings({ warnings }: { warnings: readonly string[] }) {
  const { t } = useTranslation('vehicleStock')
  if (warnings.length === 0) return null
  const texts: Partial<Record<string, string>> = {
    wertentwicklung_not_applied: t('sale.nova.warnings.wertentwicklung_not_applied'),
    eu_import_tariff_hint: t('sale.nova.warnings.eu_import_tariff_hint'),
    nedc_fractional_co2_unverified: t('sale.nova.warnings.nedc_fractional_co2_unverified'),
    fractional_co2_unverified: t('sale.nova.warnings.fractional_co2_unverified'),
    phev_weighted_wltp: t('sale.nova.warnings.phev_weighted_wltp'),
    tariff_outside_taxable_event_date: t('sale.nova.warnings.tariff_outside_taxable_event_date'),
    tariff_outside_registration_date: t('sale.nova.warnings.tariff_outside_registration_date'),
  }
  return (
    <ul className="w-full list-disc space-y-1 pl-4 text-xs text-muted-foreground">
      {warnings.map((warning) => (
        <li key={warning}>{texts[warning] ?? warning}</li>
      ))}
    </ul>
  )
}
