import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreReceiptActions, type TyreReceiptActionRecord } from '@/features/actions/workshop-command-actions'
import type { TyreReceiptController } from './use-tyre-receipt'

type Props = {
  tyreSetId: string
  eventId: string
  controller: TyreReceiptController
  access: Access
  testIdPrefix: string
}

/** Unterschreiben (until the PDF exists) and Drucken / PDF for one Einlagern event: the Cmd+K actions as page buttons. */
export function TyreReceiptActions({ tyreSetId, eventId, controller, access, testIdPrefix }: Props) {
  const { t } = useTranslation('inventory')
  const [print, sign] = useMemo(() => createTyreReceiptActions(t), [t])
  const state = controller.stateOf(eventId)
  const working = state.phase === 'working'
  const failed = state.phase === 'failed'
  const record: TyreReceiptActionRecord = { id: tyreSetId, eventId, frozen: state.frozen }
  const runContext = { print: controller.print, sign: controller.openSign }
  const printLabel = working
    ? t('tyreStorage.receipt.generating')
    : failed
      ? t('tyreStorage.receipt.retry')
      : undefined
  const blocked = working || state.legalMissing

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`${testIdPrefix}-actions`}>
      <RegistryActionButton
        action={sign}
        record={record}
        runContext={runContext}
        access={access}
        label={t('tyreStorage.receipt.sign')}
        disabled={blocked}
        className="min-h-11"
        data-testid={`${testIdPrefix}-sign`}
      />
      {state.signed ? (
        <span className="text-sm text-muted-foreground" data-testid={`${testIdPrefix}-signed`}>
          {t('tyreStorage.receipt.signed')}
        </span>
      ) : null}
      <RegistryActionButton
        action={print}
        record={record}
        runContext={runContext}
        access={access}
        label={printLabel ?? t('tyreStorage.receipt.print')}
        variant="default"
        disabled={blocked}
        className="min-h-11"
        data-testid={`${testIdPrefix}-print`}
      />
      {failed ? (
        <span role="alert" className="text-sm text-destructive">
          {t('tyreStorage.receipt.failed')}
        </span>
      ) : null}
      {state.legalMissing ? (
        <InfoHint label={t('tyreStorage.receipt.legalMissingLabel')} data-testid={`${testIdPrefix}-legal-missing`}>
          {t('tyreStorage.receipt.legalMissing')}
        </InfoHint>
      ) : null}
    </div>
  )
}
