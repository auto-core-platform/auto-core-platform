import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { useReverseVehicleCost, type VehicleLedgerEntry, type VehicleStockDetail } from '@/api/vehicle-stock'
import { useAccess } from '@/access/use-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehicleCostActions, isVehicleSold, type VehicleCostActionContext } from '@/features/actions/vehicle-stock-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Table, TableBody, TableFooter, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { VehicleRegulatorySection, type VehicleNovaClass } from '@/components/vehicles/VehicleRegulatorySection'
import {
  useLocalizedCopy,
  VEHICLE_REGULATORY_FIELDS,
} from '@/components/vehicles/vehicle-regulatory-copy'
import { FieldSaveFailures } from '@/features/interaction/use-optimistic-field-save'
import { formatCurrency } from '@/lib/utils'
import { formatDate, formatIsoDateOnly, formatOdometerKm } from '@/lib/format'
import { StockReservation } from './stock-reservation-panel'
import { useVehicleStockFieldSaves } from './useVehicleStockFieldSaves'
import { VehicleCostDialog, useCostCategoryLabel } from './VehicleCostDialog'
import { isReversibleCost } from './vehicle-cost-form'
import { groupLedgerByPurchase, isCostCredit, lateCostIds, ledgerReceipt } from './stock-ledger'

function RegistrationCertificateField({
  value,
  onSave,
}: {
  value: string | null | undefined
  onSave: (next: string) => void | Promise<void>
}) {
  const { t } = useTranslation('vehicleStock')
  const localized = useLocalizedCopy()

  return (
    <div>
      <div className="text-xs text-muted-foreground">
        {localized(VEHICLE_REGULATORY_FIELDS.registrationCertificate)}
      </div>
      <InlineEdit
        value={value}
        emptyText={t('placeholders.missing', { ns: 'common' })}
        placeholder={t('stockDetail.certificatePlaceholder')}
        onSave={onSave}
      />
    </div>
  )
}

export function StockDetailsPanel({ vehicle, vehicleId }: { vehicle: VehicleStockDetail; vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const { descriptiveSave, reserving, reserve, saveRegulatory } = useVehicleStockFieldSaves(vehicleId)

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('stockDetail.details')}</h2>
      <FieldSaveFailures
        failures={descriptiveSave.failures}
        message={(field) =>
          t('stockDetail.fieldSaveFailed', {
            record: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
            field: t(`stockDetail.fieldLabels.${field}`),
          })
        }
        onRetry={descriptiveSave.retry}
        onDismiss={descriptiveSave.dismiss}
      />
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.mileage')}</div>
        <InlineEdit
          value={vehicle.mileage != null ? String(vehicle.mileage) : ''}
          emptyText={t('placeholders.missing', { ns: 'common' })}
          placeholder={t('stockDetail.mileage')}
          formatDisplay={(raw) => formatOdometerKm(Number(raw))}
          onSave={(next) => descriptiveSave.saveField('mileage', next)}
        />
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.color')}</div>
        <InlineEdit
          value={vehicle.color}
          emptyText={t('placeholders.missing', { ns: 'common' })}
          placeholder={t('stockDetail.color')}
          onSave={(next) => descriptiveSave.saveField('color', next)}
        />
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.keyNumber')}</div>
        <InlineEdit
          value={vehicle.key_number}
          emptyText={t('placeholders.missing', { ns: 'common' })}
          placeholder={t('stockDetail.keyNumber')}
          onSave={(next) => descriptiveSave.saveField('key_number', next)}
        />
      </div>
      <RegistrationCertificateField
        value={vehicle.registration_certificate_no}
        onSave={(next) => descriptiveSave.saveField('registration_certificate_no', next)}
      />
      <VehicleRegulatorySection
        mode="inline"
        values={{
          first_registration_date:
            typeof vehicle.first_registration_date === 'string'
              ? vehicle.first_registration_date.slice(0, 10)
              : vehicle.first_registration_date ?? null,
          co2_wltp_g_km: vehicle.co2_wltp_g_km ?? null,
          co2_nedc_g_km: vehicle.co2_nedc_g_km ?? null,
          typenschein_no: vehicle.typenschein_no ?? null,
          nova_class: (vehicle.nova_class as VehicleNovaClass | null) ?? null,
          emission_class: vehicle.emission_class ?? null,
        }}
        onChange={(patch) => void saveRegulatory(patch)}
        renderInlineField={(field, label, value, onSave) => (
          <div key={field}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <InlineEdit
              value={value}
              emptyText={t('placeholders.missing', { ns: 'common' })}
              onSave={onSave}
              ariaLabel={label}
              formatDisplay={field === 'first_registration_date' ? (raw) => formatIsoDateOnly(raw) : undefined}
            />
          </div>
        )}
      />
      <StockReservation vehicle={vehicle} reserving={reserving} reserve={reserve} />
    </div>
  )
}

function LedgerReceiptCell({ entry, vehicle }: { entry: VehicleLedgerEntry; vehicle: VehicleStockDetail }) {
  const receipt = ledgerReceipt(entry, vehicle)
  if (!receipt) return <>–</>
  return (
    <Link to={receipt.to} className="min-h-11 inline-flex items-center whitespace-nowrap underline underline-offset-2 sm:min-h-0">
      {receipt.label}
    </Link>
  )
}

function useCostRowPrefix(entry: VehicleLedgerEntry, late: boolean): string {
  const { t } = useTranslation('vehicleStock')
  const parts = [
    entry.entry_type === 'COST_OF_SALE_CORRECTION' ? t('stockDetail.cost.saleResult') : null,
    late ? t('stockDetail.cost.late') : null,
    entry.reversal_of_id ? t('stockDetail.cost.reversal') : null,
    isCostCredit(entry) ? t('stockDetail.cost.kinds.CREDIT') : null,
  ]
  return parts.map((part) => (part ? `${part}: ` : '')).join('')
}

function LedgerEntryLabel({ entry, late }: { entry: VehicleLedgerEntry; late: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const categoryLabel = useCostCategoryLabel()
  const prefix = useCostRowPrefix(entry, late)
  if (!entry.cost_category) {
    const labels: Record<string, string> = {
      PURCHASE: t('stockDetail.ledgerTypes.PURCHASE'),
      PURCHASE_CORRECTION: t('stockDetail.ledgerTypes.PURCHASE_CORRECTION'),
      COST_OF_SALE_CORRECTION: t('stockDetail.ledgerTypes.COST_OF_SALE_CORRECTION'),
      WORKSHOP_COST: t('stockDetail.ledgerTypes.WORKSHOP_COST'),
      ADJUSTMENT: t('stockDetail.ledgerTypes.ADJUSTMENT'),
      SALE: t('stockDetail.ledgerTypes.SALE'),
    }
    return <>{labels[entry.entry_type] ?? entry.entry_type}</>
  }
  // A cost booked by a preparation order carries the text of its fee line (AUT-4682).
  const lineText = entry.workshop_order_id ? entry.notes : null
  const detail = [entry.supplier, entry.document_reference, lineText].filter(Boolean).join(' · ')
  return (
    <>
      <div>
        {prefix}
        {categoryLabel(entry.cost_category)}
      </div>
      {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
    </>
  )
}

function LedgerRow({ entry, late, vehicle, children }: { entry: VehicleLedgerEntry; late: boolean; vehicle: VehicleStockDetail; children: ReactNode }) {
  return (
    <TableRow>
      <TableCell>{formatDate(entry.posting_date)}</TableCell>
      <TableCell>
        <LedgerEntryLabel entry={entry} late={late} />
      </TableCell>
      <TableCell className="text-right">{formatCurrency(entry.amount)}</TableCell>
      <TableCell>
        <LedgerReceiptCell entry={entry} vehicle={vehicle} />
      </TableCell>
      {children}
    </TableRow>
  )
}

/** A car bought more than once: rows sit under their Ankauf, earlier ones closed (AUT-3580). */
function LedgerGroups({
  entries,
  vehicle,
  canReverse,
  renderRow,
}: {
  entries: VehicleLedgerEntry[]
  vehicle: VehicleStockDetail
  canReverse: boolean
  renderRow: (entry: VehicleLedgerEntry, current: boolean) => ReactNode
}) {
  const { t } = useTranslation('vehicleStock')
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set())
  const groups = groupLedgerByPurchase(entries)
  if (groups.length < 2) return <>{entries.map((entry) => renderRow(entry, true))}</>
  const toggle = (index: number) =>
    setOpened((current) => {
      const next = new Set(current)
      if (!next.delete(index)) next.add(index)
      return next
    })
  return (
    <>
      {groups.map((group, index) => {
        const current = index === groups.length - 1
        const open = current || opened.has(index)
        const label = t('stockDetail.ledgerPurchaseGroup', {
          number: vehicle.purchases?.find((p) => p.id === group.purchaseId)?.purchase_number ?? '–',
        })
        return (
          <Fragment key={group.entries[0].id}>
            <TableRow>
              <TableCell colSpan={canReverse ? 5 : 4} className="bg-muted/50 font-medium">
                {current ? (
                  label
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-sm:min-h-11 -ml-2"
                    aria-expanded={open}
                    data-action-exempt="ui-state"
                    onClick={() => toggle(index)}
                  >
                    {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
                    {label}
                  </Button>
                )}
              </TableCell>
            </TableRow>
            {open ? group.entries.map((entry) => renderRow(entry, current)) : null}
          </Fragment>
        )
      })}
    </>
  )
}

/** The cost ledger is internal: the API omits `ledger_entries` without `vehicle_stock.cost.read`, then no panel shows. */
export function StockLedgerPanel({ vehicleId, vehicle }: { vehicleId: string; vehicle: VehicleStockDetail }) {
  if (!vehicle.ledger_entries) return null
  return <StockLedgerPanelContent vehicleId={vehicleId} vehicle={vehicle} entries={vehicle.ledger_entries} />
}

function StockLedgerPanelContent({ vehicleId, vehicle, entries }: { vehicleId: string; vehicle: VehicleStockDetail; entries: VehicleLedgerEntry[] }) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const reverse = useReverseVehicleCost(vehicleId)
  const [costOpen, setCostOpen] = useState(false)
  const openCost = useCallback(() => setCostOpen(true), [])
  useActionParamOpen(ENTITY_ACTION_IDS.vehicleStockCostAdd, openCost)
  const actions = useMemo(() => createVehicleCostActions(t), [t])
  const runContext = useMemo<VehicleCostActionContext>(
    () => ({
      openDialog: openCost,
      reverse: async (entryId) => {
        try {
          await reverse.mutateAsync(entryId)
          toast.success(t('stockDetail.cost.reversed'))
        } catch (error) {
          toast.error(getErrorMessage(error, t('stockDetail.cost.reverseFailed')))
        }
      },
    }),
    [openCost, reverse, t],
  )
  const canReverse = actions.reverse.isAllowed(access) && actions.reverse.isEnabled({ ...vehicle, entryId: 'any' })
  const late = lateCostIds(entries)

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('stockDetail.ledger')}</h2>
        <RegistryActionButton
          action={actions.add}
          record={vehicle}
          runContext={runContext}
          access={access}
          showIcon={false}
          size="sm"
          className="max-sm:min-h-11"
        />
      </div>
      {entries.length === 0 ? (
        <Empty className="p-6 md:p-6">
          <EmptyDescription>{t('stockDetail.noLedger')}</EmptyDescription>
        </Empty>
      ) : (
        <Table scrollCue>
          <TableHeader>
            <TableRow>
              <TableHead>{t('stockDetail.ledgerDate')}</TableHead>
              <TableHead>{t('stockDetail.ledgerType')}</TableHead>
              <TableHead className="text-right">{t('stockDetail.ledgerAmount')}</TableHead>
              <TableHead>{t('stockDetail.ledgerReceipt')}</TableHead>
              {canReverse ? (
                <TableHead className="w-0">
                  <span className="sr-only">{t('stockDetail.cost.reverse')}</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            <LedgerGroups
              entries={entries}
              vehicle={vehicle}
              canReverse={canReverse}
              renderRow={(entry, current) => (
                <LedgerRow key={entry.id} entry={entry} late={late.has(entry.id)} vehicle={vehicle}>
                  {canReverse ? (
                    <TableCell className="text-right">
                      {current && isReversibleCost(entry, entries) ? (
                        <RegistryActionButton
                          action={actions.reverse}
                          record={{ ...vehicle, entryId: entry.id }}
                          runContext={runContext}
                          access={access}
                          variant="ghost"
                          showIcon={false}
                          size="sm"
                          className="max-sm:min-h-11"
                        />
                      ) : null}
                    </TableCell>
                  ) : null}
                </LedgerRow>
              )}
            />
          </TableBody>
          <TableFooter>
            <TableRow data-testid="ledger-total">
              <TableCell colSpan={2} className="font-medium">
                {t('stockDetail.ledgerTotal')}
              </TableCell>
              <TableCell className="text-right font-medium">{formatCurrency(vehicle.cost_basis)}</TableCell>
              <TableCell colSpan={canReverse ? 2 : 1} />
            </TableRow>
          </TableFooter>
        </Table>
      )}
      <VehicleCostDialog vehicleId={vehicleId} open={costOpen} onOpenChange={setCostOpen} sold={isVehicleSold(vehicle)} />
    </div>
  )
}
