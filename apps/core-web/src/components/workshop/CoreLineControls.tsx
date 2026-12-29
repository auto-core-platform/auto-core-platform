import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAddWorkshopCoreLine, useSetWorkshopCoreValue, type CoreLineKind } from '@/api/workshop-core-lines'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createCoreLinesAction } from '@/features/actions/core-line-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { sanitizeActionIdSegment } from '@/features/actions/work-order-row-actions'
import { coreLineAmountRequired, coreLineOptions, isDepositLine } from '@/features/workshop/core-line-options'
import { parseLocalizedAmount } from '@/lib/euro-input'
import { formatNumber } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { cn } from '@/lib/utils'
import { CoreLineSettingsContext, TaskCoreLinesContext, type CoreLineSettings } from './line-tax-rates-context'
import type { TaskLineItem } from './TaskLineItemEditor'

type Props = {
  item: TaskLineItem
  readOnly: boolean
  orderId: string
  taskId: string
  /** Cmd+K opened the panel: whatever hides it has to show it. */
  onOpen?: () => void
}

type PanelProps = Omit<Props, 'readOnly'> & { settings: CoreLineSettings }

/** Entered net amount; empty is "use the default", anything else must be a number of 0 or more. */
function readAmount(text: string, language: string): number | undefined | null {
  if (!text.trim()) return undefined
  const value = parseLocalizedAmount(text, language)
  return value !== null && value >= 0 ? value : null
}

function AddLineForm({ item, orderId, taskId, settings }: PanelProps) {
  const { t, i18n } = useTranslation('workshop')
  const add = useAddWorkshopCoreLine()
  const lineItems = useContext(TaskCoreLinesContext)
  const options = coreLineOptions(item, lineItems, settings)
  const [chosen, setChosen] = useState<CoreLineKind | null>(null)
  const [text, setText] = useState('')
  const kind = chosen && options.includes(chosen) ? chosen : options[0]
  if (!kind) return null
  const amount = readAmount(text, i18n.language)
  const missing = amount === undefined && coreLineAmountRequired(kind, settings)
  const reason = amount === null ? t('coreLines.amountInvalid') : missing ? t('coreLines.amountMissing') : null
  const reasonId = `core-add-reason-${item.id}`

  const submit = async () => {
    try {
      await add.mutateAsync({ orderId, taskId, lineItemId: item.id, kind, amountNet: amount ?? undefined })
      setText('')
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('coreLines.failed')))
    }
  }

  return (
    <div className='space-y-1'>
      <div className='flex flex-wrap items-end gap-2'>
        <div className='space-y-1'>
          <Label htmlFor={`core-kind-${item.id}`}>{t('coreLines.kind')}</Label>
          <select
            id={`core-kind-${item.id}`}
            className={cn(mobileNativeSelectClass, 'min-h-11 w-auto')}
            value={kind}
            onChange={(event) => setChosen(event.target.value as CoreLineKind)}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {t(`coreLines.kinds.${option}`)}
              </option>
            ))}
          </select>
        </div>
        <div className='space-y-1'>
          <Label htmlFor={`core-amount-${item.id}`}>{t('coreLines.amount')}</Label>
          <Input
            id={`core-amount-${item.id}`}
            inputMode='decimal'
            className='min-h-11 w-28'
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          data-action-id={ENTITY_ACTION_IDS.workOrderCoreLines}
          disabled={Boolean(reason) || add.isPending}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={() => void submit()}
        >
          {t('coreLines.add')}
        </Button>
      </div>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

/** DE: the actual value of the old part, instead of 10 % of the list price. */
function CoreValueForm({ item, orderId, taskId }: Omit<PanelProps, 'settings'>) {
  const { t, i18n } = useTranslation('workshop')
  const setValue = useSetWorkshopCoreValue()
  const stored = item.coreValueNet == null ? '' : formatNumber(item.coreValueNet, { useGrouping: false, minimumFractionDigits: 2 })
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? stored
  const amount = readAmount(text, i18n.language)
  const reason = amount === null ? t('coreLines.amountInvalid') : draft === null ? t('coreLines.unchanged') : null
  const reasonId = `core-value-reason-${item.id}`

  const submit = async () => {
    try {
      await setValue.mutateAsync({ orderId, taskId, lineItemId: item.id, coreValueNet: amount ?? null })
      setDraft(null)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('coreLines.failed')))
    }
  }

  return (
    <div className='space-y-1'>
      <div className='flex flex-wrap items-end gap-2'>
        <div className='space-y-1'>
          <Label htmlFor={`core-value-${item.id}`}>{t('coreLines.coreValue')}</Label>
          <Input
            id={`core-value-${item.id}`}
            inputMode='decimal'
            className='min-h-11 w-28'
            placeholder={t('coreLines.coreValueDefault')}
            value={text}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          data-action-id={ENTITY_ACTION_IDS.workOrderCoreLines}
          disabled={Boolean(reason) || setValue.isPending}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={() => void submit()}
        >
          {t('coreLines.saveValue')}
        </Button>
      </div>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

/** DE: the deposit is due only when no old battery comes back, so it is offered and billed on request. */
function BatteryDepositOffer({ item, orderId, taskId }: Omit<PanelProps, 'settings'>) {
  const { t } = useTranslation('workshop')
  const add = useAddWorkshopCoreLine()
  const lines = useContext(TaskCoreLinesContext)
  if (lines.some((line) => line.linkedLineId === item.id && line.lineKind === 'BATTERY_DEPOSIT')) return null

  const submit = async () => {
    try {
      await add.mutateAsync({ orderId, taskId, lineItemId: item.id, kind: 'BATTERY_DEPOSIT', amountNet: undefined })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('coreLines.failed')))
    }
  }

  return (
    <Button
      type='button'
      variant='outline'
      size='sm'
      className={cn(SIDE_ACTION, 'whitespace-normal')}
      data-action-id={ENTITY_ACTION_IDS.workOrderCoreLines}
      disabled={add.isPending}
      onClick={() => void submit()}
    >
      {t('coreLines.batteryOffer')}
    </Button>
  )
}

/** Opens and closes the panel of one part line; also offered in Cmd+K. */
function PartLineCore(props: PanelProps) {
  const { item, settings, orderId, onOpen } = props
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const access = useActionAccess()
  const name = item.description || item.itemNo
  const record = useMemo(() => ({ id: orderId }), [orderId])
  const context = useMemo(
    () => ({
      openCoreLines: () => {
        setOpen(true)
        onOpen?.()
      },
    }),
    [onOpen],
  )
  const definitions = useMemo(
    () => [createCoreLinesAction(t('coreLines.paletteLabel', { name }), `${ENTITY_ACTION_IDS.workOrderCoreLines}.${sanitizeActionIdSegment(item.id)}`)],
    [item.id, name, t],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, name)
  const exchange = settings.country === 'DE' && item.lineKind === 'PART_EXCHANGE'

  return (
    <div className='space-y-2'>
      {exchange && settings.flatRateFarmer && (
        <p className='flex items-center gap-1 text-xs text-muted-foreground'>
          {t('coreLines.farmer')}
          <InfoHint label={t('coreLines.farmerHintLabel')}>{t('coreLines.farmerHint')}</InfoHint>
        </p>
      )}
      {settings.country === 'DE' && item.starterBattery && <BatteryDepositOffer {...props} />}
      <Button
        type='button'
        variant='outline'
        size='sm'
        className={SIDE_ACTION}
        data-action-exempt='ui-state'
        aria-expanded={open}
        aria-label={t('coreLines.toggleAria', { name })}
        onClick={() => setOpen((value) => !value)}
      >
        {t('coreLines.toggle')}
      </Button>
      {open && (
        <div className='space-y-2 rounded-md border p-2'>
          <AddLineForm {...props} />
          {exchange && !settings.flatRateFarmer && <CoreValueForm {...props} />}
        </div>
      )}
    </div>
  )
}

/** AUT-644: core charge (Pfand) and Altteil controls under a workshop line. */
export function CoreLineControls({ readOnly, ...props }: Props) {
  const { t } = useTranslation('workshop')
  const settings = useContext(CoreLineSettingsContext)
  if (readOnly || !settings) return null
  if (isDepositLine(props.item)) {
    return <p className='text-xs text-muted-foreground'>{t('coreLines.returnedAtOnce')}</p>
  }
  if (props.item.type !== 'PART' || props.item.id.startsWith('li-') || props.item.id.startsWith('tmp-')) return null
  return <PartLineCore {...props} settings={settings} />
}
