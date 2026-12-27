import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useLocations } from '@/api/locations'
import { useStockTransfer } from '@/api/stock-transfers'
import type { StockTransfer } from '@/api/stock-transfers'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { StockTransferClarificationCard } from './StockTransferClarificationCard'
import { StockTransferDetailHeader } from './StockTransferDetailHeader'
import { SiteSwitchHint } from './SiteSwitchHint'
import { StockTransferHistoryCard } from './StockTransferHistoryCard'
import { formatNeededBy, WorkshopOrderLink } from './stock-transfer-context-display'
import { StockTransferLinesCard } from './StockTransferLinesCard'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { canSubmitShip } from './stock-transfer-permissions'
import { hasInvalidShipQty, toShipTransfer } from './ship-quantities'
import {
  useFulfilmentActions,
  useRequestActions,
  useTransferAccess,
  useTransferLabels,
  useTransferLineInputs,
} from './use-stock-transfer-detail'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'

interface TransferSectionProps {
  transfer: StockTransfer
  access: TransferAccess
}

function SiteSwitchHints({ transfer, access }: TransferSectionProps) {
  const { t } = useTranslation(["inventory"]);
  const source = {
    siteId: transfer.fromSiteId,
    siteName: transfer.fromSiteName ?? null,
    site:
      transfer.fromSiteName ??
      t("inventory:stockTransfers.detail.switchToSourceSiteFallback"),
  };
  const destination = {
    siteId: transfer.toSiteId,
    siteName: transfer.toSiteName ?? null,
    site:
      transfer.toSiteName ??
      t("inventory:stockTransfers.detail.switchToDestSiteFallback"),
  };
  const hints = [
    {
      needed: access.needsFromSiteForShip,
      ...source,
      messageKey: "switchToSourceSite" as const,
    },
    {
      needed: access.needsFromSiteForAccept,
      ...source,
      messageKey: "switchToSourceSiteForReturn" as const,
    },
    {
      needed: access.needsToSiteForReceive,
      ...destination,
      messageKey: "switchToDestSite" as const,
    },
  ];

  return (
    <>
      {hints
        .filter((hint) => hint.needed)
        .map(({ messageKey, siteId, siteName, site }) => (
          <SiteSwitchHint
            key={messageKey}
            transferId={transfer.id}
            transferNumber={transfer.transferNumber}
            siteId={siteId}
            siteName={siteName}
            message={t(`inventory:stockTransfers.detail.${messageKey}`, {
              site,
            })}
          />
        ))}
    </>
  );
}

function TransferRouteCard({ transfer }: { transfer: StockTransfer }) {
  const { t } = useTranslation(['inventory'])

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t('inventory:stockTransfers.detail.routeTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm sm:grid sm:grid-cols-2 sm:gap-6 sm:space-y-0">
        <div>
          <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.from')}</p>
          <p className="font-medium">{transfer.fromSiteName ?? transfer.fromSiteId}</p>
        </div>
        <div>
          <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.to')}</p>
          <p className="font-medium">{transfer.toSiteName ?? transfer.toSiteId}</p>
        </div>
        {transfer.neededBy ? (
          <div>
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.neededBy')}</p>
            <p className="font-medium">{formatNeededBy(transfer.neededBy)}</p>
          </div>
        ) : null}
        {transfer.workshopOrderId ? (
          <div>
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.workshopOrder')}</p>
            <WorkshopOrderLink transfer={transfer} />
          </div>
        ) : null}
        {transfer.note ? (
          <div className="sm:col-span-2">
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.note')}</p>
            <p className="whitespace-pre-wrap break-words">{transfer.note}</p>
          </div>
        ) : null}
        {transfer.rejectReason ? (
          <div>
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.rejectReason')}</p>
            <p>{transfer.rejectReason}</p>
          </div>
        ) : null}
        {transfer.returnReason ? (
          <div>
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.returnReasonLabel')}</p>
            <p>{t(`inventory:stockTransfers.detail.returnReasons.${transfer.returnReason}`)}</p>
          </div>
        ) : null}
        {transfer.cancelReason ? (
          <div>
            <p className="text-muted-foreground">{t('inventory:stockTransfers.detail.cancelReason')}</p>
            <p>{transfer.cancelReason}</p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function isShipReady(transfer: StockTransfer, inputs: ReturnType<typeof useTransferLineInputs>): boolean {
  if (hasInvalidShipQty(transfer, inputs.shipQtyByLine)) return false
  return canSubmitShip(
    toShipTransfer(transfer, inputs.shipQtyByLine),
    inputs.sourceLocationByLine,
    inputs.splitByLine,
  )
}

export default function StockTransferDetail() {
  const { t } = useTranslation(['inventory', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const { id = '' } = useParams<{ id: string }>()
  const { data: transfer, isLoading, error } = useStockTransfer(id)
  useDocumentTitle(transfer?.transferNumber)

  const { access, memberSiteIds } = useTransferAccess(id, transfer)
  const { data: locations = [] } = useLocations({
    enabled:
      access.showApproveSourceBin || access.showShipControls || access.showReceiveControls || access.canAcceptReturn,
  })
  const labels = useTransferLabels(locations)
  const inputs = useTransferLineInputs()
  const requestActions = useRequestActions(id, inputs)
  const fulfilmentActions = useFulfilmentActions(id, access, inputs)

  if (isLoading) {
    return <DetailSkeleton label={t('inventory:stockTransfers.detail.loading')} />
  }

  if (error || !transfer) {
    return (
      <Empty>
        <EmptyDescription>{t('inventory:stockTransfers.detail.notFound')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-6">
      <StockTransferDetailHeader
        transfer={transfer}
        access={access}
        shipReady={isShipReady(transfer, inputs)}
        inputs={inputs}
        requestActions={requestActions}
        fulfilmentActions={fulfilmentActions}
        bins={locations.filter((location) => location.type === 'bin')}
      />
      <SiteSwitchHints transfer={transfer} access={access} />
      <div className="space-y-6">
        <StockTransferClarificationCard transfer={transfer} access={access} setLineError={inputs.setLineError} />
        <TransferRouteCard transfer={transfer} />
        <StockTransferLinesCard
          transfer={transfer}
          access={access}
          memberSiteIds={memberSiteIds}
          labels={labels}
          locations={locations}
          inputs={inputs}
        />
        <StockTransferHistoryCard transferId={transfer.id} />
      </div>
    </div>
  )
}
