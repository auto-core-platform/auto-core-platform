import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { TyreReceiptActions } from './TyreReceiptActions'
import { TyreReceiptSignatureSheet } from './TyreReceiptSignatureSheet'
import type { TyreReceiptPage } from './use-tyre-receipt-page'

/** Einlagerungsschein of the latest Einlagern, shown on the set page right after storing. */
export function TyreReceiptCard({ receipt, tyreSetId, inStorage }: { receipt: TyreReceiptPage; tyreSetId: string; inStorage: boolean }) {
  const { t } = useTranslation('inventory')
  const { controller, latestEventId } = receipt
  if (!receipt.enabled || !latestEventId) return null

  return (
    <>
      {inStorage ? (
        <Card className="no-print" data-testid="tyre-receipt-card">
          <CardHeader>
            <CardTitle>{t('tyreStorage.receipt.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <TyreReceiptActions
              tyreSetId={tyreSetId}
              eventId={latestEventId}
              controller={controller}
              access={receipt.access}
              testIdPrefix="tyre-receipt-card"
            />
          </CardContent>
        </Card>
      ) : null}
      {controller.signEventId !== null ? (
        <LazyNamespaceContentGate namespaces={['workshop', 'pdf']}>
          <TyreReceiptSignatureSheet
            open
            onClose={controller.closeSign}
            onSubmit={(input) => controller.submitSignature(controller.signEventId ?? latestEventId, input)}
          />
        </LazyNamespaceContentGate>
      ) : null}
    </>
  )
}
