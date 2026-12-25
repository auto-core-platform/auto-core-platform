import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNovaCalculate } from '@/api/nova'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { formatNovaPreviewWarning } from './nova-preview-warnings'
import { NovaStandardDates } from './NovaStandardDates'
import { NovaTariffChoice } from './NovaTariffChoice'
import { standardNovaRequest, withChosenTariff } from './nova-transition-rule'

type NovaPreviewPanelProps = {
  vehicleId: string
  firstRegistrationDate: string | null
  co2Wltp: number | null
  co2Nedc: number | null
  typenscheinNo: string | null
  novaClass: string | null
  initialNetPriceEuro?: number | string | null
}

type PreviewMode = 'v1' | 'eu_used_m1_2024'

export function NovaPreviewPanel({
  vehicleId,
  firstRegistrationDate,
  co2Wltp,
  co2Nedc,
  typenscheinNo,
  novaClass,
  initialNetPriceEuro,
}: NovaPreviewPanelProps) {
  const { t } = useTranslation('vehicles')
  const emDash = t('shared.emDash')

  const [previewMode, setPreviewMode] = useState<PreviewMode>('v1')
  const [netPrice, setNetPrice] = useState(
    initialNetPriceEuro == null ? '' : String(initialNetPriceEuro),
  )
  const [taxableEventDate, setTaxableEventDate] = useState('')
  const [valueBasis, setValueBasis] = useState<'achtelung' | 'known_new_net'>(
    'achtelung',
  )
  const [originalNewNet, setOriginalNewNet] = useState('')
  const [contractDate, setContractDate] = useState('')
  const [chosenTariff, setChosenTariff] = useState('')
  const [hasCurrentCalculation, setHasCurrentCalculation] = useState(false)
  const { mutate, reset, data, error, isPending } = useNovaCalculate()
  const shown = withChosenTariff(data, chosenTariff)

  useEffect(() => {
    setHasCurrentCalculation(false)
    reset()
    setPreviewMode('v1')
    setNetPrice(initialNetPriceEuro == null ? '' : String(initialNetPriceEuro))
    setTaxableEventDate('')
    setContractDate('')
    setValueBasis('achtelung')
    setOriginalNewNet('')
  }, [
    vehicleId,
    firstRegistrationDate,
    co2Wltp,
    co2Nedc,
    typenscheinNo,
    novaClass,
    initialNetPriceEuro,
    reset,
  ])

  const netPriceEuro = Number(netPrice)
  const originalNewNetEuro = Number(originalNewNet)
  const canCalculate =
    netPrice.trim() !== '' && Number.isFinite(netPriceEuro) && netPriceEuro >= 0
  const euSliceReady =
    previewMode !== 'eu_used_m1_2024' ||
    (taxableEventDate.trim() !== '' &&
      co2Wltp !== null &&
      Number.isInteger(co2Wltp) &&
      (valueBasis !== 'known_new_net' ||
        (originalNewNet.trim() !== '' &&
          Number.isFinite(originalNewNetEuro) &&
          originalNewNetEuro > 0)))
  const calculationError = error as (Error & { code?: string }) | null

  const euSliceLegalBasis = t('novaPreview.euSliceLegalBasis')

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-labelledby="nova-preview-title">
      <h3 id="nova-preview-title" className="text-sm font-semibold text-foreground">
        {t('novaPreview.title')}
      </h3>

      <fieldset className="space-y-2 text-sm">
        <legend className="text-muted-foreground">{t('novaPreview.previewMode')}</legend>
        <label className="flex max-sm:min-h-11 pointer-coarse:min-h-11 items-center gap-2">
          <input
            type="radio"
            name="nova-preview-mode"
            checked={previewMode === 'v1'}
            onChange={() => {
              setPreviewMode('v1')
              setValueBasis('achtelung')
              setOriginalNewNet('')
              setHasCurrentCalculation(false)
              reset()
            }}
          />
          <span>{t('novaPreview.modeStandard')}</span>
        </label>
        <label className="flex max-sm:min-h-11 pointer-coarse:min-h-11 items-center gap-2">
          <input
            type="radio"
            name="nova-preview-mode"
            checked={previewMode === 'eu_used_m1_2024'}
            onChange={() => {
              setPreviewMode('eu_used_m1_2024')
              setHasCurrentCalculation(false)
              reset()
            }}
          />
          <span>{t('novaPreview.modeEuUsedM1')}</span>
        </label>
      </fieldset>

      {previewMode === 'eu_used_m1_2024' ? (
        <p className="text-xs text-muted-foreground" role="note">
          {euSliceLegalBasis}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 space-y-1 text-sm">
          <span className="text-muted-foreground">{t('novaPreview.netPrice')}</span>
          <Input
            aria-label={t('novaPreview.netPriceAria')}
            type="number"
            min={0}
            step="0.01"
            value={netPrice}
            onChange={(event) => {
              setNetPrice(event.target.value)
              setHasCurrentCalculation(false)
              reset()
            }}
          />
        </label>
        {previewMode === 'v1' ? (
          <NovaStandardDates
            deliveryDate={taxableEventDate}
            contractDate={contractDate}
            onDeliveryDateChange={(next) => {
              setTaxableEventDate(next)
              setHasCurrentCalculation(false)
              reset()
            }}
            onContractDateChange={(next) => {
              setContractDate(next)
              setHasCurrentCalculation(false)
              reset()
            }}
          />
        ) : null}
        {previewMode === 'eu_used_m1_2024' ? (
          <>
            <label className="min-w-48 space-y-1 text-sm">
              <span className="text-muted-foreground">{t('novaPreview.taxableEventDate')}</span>
              <DateField
                aria-label={t('novaPreview.taxableEventAria')}
                value={taxableEventDate}
                onChange={(next) => {
                  setTaxableEventDate(next)
                  setHasCurrentCalculation(false)
                  reset()
                }}
              />
            </label>
            <label className="min-w-48 space-y-1 text-sm">
              <span className="text-muted-foreground">{t('novaPreview.valueDevelopment')}</span>
              <select
                aria-label={t('novaPreview.valueDevelopmentAria')}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm md:text-sm"
                value={valueBasis}
                onChange={(event) => {
                  setValueBasis(event.target.value as 'achtelung' | 'known_new_net')
                  setHasCurrentCalculation(false)
                  reset()
                }}
              >
                <option value="achtelung">{t('novaPreview.valueBasisAchtelung')}</option>
                <option value="known_new_net">{t('novaPreview.valueBasisKnownNewNet')}</option>
              </select>
            </label>
            {valueBasis === 'known_new_net' ? (
              <label className="min-w-48 space-y-1 text-sm">
                <span className="text-muted-foreground">{t('novaPreview.originalNewNet')}</span>
                <Input
                  aria-label={t('novaPreview.originalNewNetAria')}
                  type="number"
                  min={0}
                  step="0.01"
                  value={originalNewNet}
                  onChange={(event) => {
                    setOriginalNewNet(event.target.value)
                    setHasCurrentCalculation(false)
                    reset()
                  }}
                />
              </label>
            ) : null}
          </>
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={
            !vehicleId || !canCalculate || !euSliceReady || isPending
          }
          onClick={guardDateSave(() => {
            reset()
            setChosenTariff('')
            setHasCurrentCalculation(true)
            if (previewMode === 'eu_used_m1_2024') {
              mutate({
                vehicleId,
                netPriceEuro,
                importMode: 'eu_used_m1',
                vehicleClass: 'passenger_z3',
                driveType: 'ICE',
                emissionCycle: 'WLTP',
                co2GramsPerKm: co2Wltp!,
                taxableEventDate,
                valueBasis,
                ...(valueBasis === 'known_new_net'
                  ? { originalNewNetEuro }
                  : {}),
              })
            } else {
              mutate(standardNovaRequest(vehicleId, netPriceEuro, taxableEventDate, contractDate))
            }
          })}
        >
          {isPending ? t('novaPreview.calculating') : t('novaPreview.calculate')}
        </Button>
      </div>

      {calculationError?.code === 'MISSING_CO2' ? (
        <p className="text-sm text-warning" role="status">
          {t('novaPreview.missingCo2')}
        </p>
      ) : null}
      {calculationError && calculationError.code !== 'MISSING_CO2' ? (
        <p className="text-sm text-destructive" role="alert">
          {getErrorMessage(calculationError, t('apiErrors.nova.calculateFailed', { ns: 'common' }))}
        </p>
      ) : null}

      {shown && hasCurrentCalculation ? (
        <div className="space-y-2 border-t pt-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{t('novaPreview.calculatedNova')}</span>
            <strong>{formatCurrency(shown.novaAmountEuro)}</strong>
          </div>
          <NovaTariffChoice
            rule={shown.transitionRule}
            selected={shown.tariffVersionId}
            onSelect={setChosenTariff}
          />
          <div className="text-xs text-muted-foreground">
            {t('novaPreview.tariffVersion', { id: shown.tariffVersionId })}
          </div>
          {shown.tariffSelectionBasis ? (
            <div className="text-xs text-muted-foreground">
              {t('novaPreview.tariffSelection', {
                basis: shown.tariffSelectionBasis,
                dateSuffix: shown.tariffSelectionDate
                  ? t('novaPreview.tariffSelectionDateSuffix', { date: shown.tariffSelectionDate })
                  : '',
              })}
            </div>
          ) : null}
          {shown.intermediates ? (
            <div className="text-xs text-muted-foreground">
              {t('novaPreview.valueDevelopmentDetail', {
                basis: shown.intermediates.valueBasis,
                numerator: shown.intermediates.valueDevelopmentFactor.numerator,
                denominator: shown.intermediates.valueDevelopmentFactor.denominator,
                years: shown.intermediates.fullYearsElapsed,
              })}
            </div>
          ) : null}
          <div className="text-xs text-muted-foreground">
            {t('novaPreview.appliedRules', {
              rules: shown.appliedRuleIds.length ? shown.appliedRuleIds.join(', ') : emDash,
            })}
          </div>
          {shown.warnings.length ? (
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
              {shown.warnings.map((warning) => (
                <li key={warning}>{formatNovaPreviewWarning(warning)}</li>
              ))}
            </ul>
          ) : null}
          {shown.hasScopeLimitations ? (
            <p className="text-sm font-medium text-warning" role="status">
              {t('novaPreview.scopeLimited')}
            </p>
          ) : null}
          {shown.hasUnverifiedRules ? (
            <p className="text-sm font-medium text-warning">
              {t('novaPreview.unverifiedRules')}
            </p>
          ) : null}
          {previewMode === 'eu_used_m1_2024' ? (
            <p className="text-xs text-muted-foreground" role="status">
              {euSliceLegalBasis}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
