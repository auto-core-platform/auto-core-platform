import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  useWorkshopEstimateVersion,
  useWorkshopOrderEstimate,
  draftPreviewState,
  workshopEstimatePdfFilename,
  workshopEstimatePdfPath,
  type WorkshopEstimate,
  type WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import { SIDE_ACTION, SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { Card } from '@/components/ui/card'
import { EstimateCostFrame } from '@/components/workshop/EstimateCostFrame'
import { EstimateLoadError, latestVersionOf, VersionDetails, VersionTotal } from '@/components/workshop/WorkshopEstimateCard'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderEstimateActions,
  latestDownloadableEstimateVersion,
  type WorkOrderEstimateActionContext,
  type WorkOrderEstimateActionRecord,
} from '@/features/actions/work-order-estimate-actions'
import { downloadPdfFromGetUrl } from '@/lib/async-pdf'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Reads the stored PDF only: members who read estimates cannot have one generated. */
function useStoredPdfDownload(estimateNumber: string) {
  const { t } = useTranslation('workshop')
  const [downloadingVersionId, setDownloadingVersionId] = useState<string | null>(null)
  const download = async (version: WorkshopEstimateVersionSummary) => {
    setDownloadingVersionId(version.id)
    try {
      const blob = await downloadPdfFromGetUrl(workshopEstimatePdfPath(version.id))
      triggerBlobDownload(blob, workshopEstimatePdfFilename(estimateNumber, version.version))
      toast.success(t('estimateCard.toast.pdfDownloaded'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('estimateCard.toast.pdfFailed')))
    } finally {
      setDownloadingVersionId(null)
    }
  }
  return { downloadingVersionId, download }
}

function ReadOnlyVersions({ orderId, orderStatus, estimate }: { orderId: string; orderStatus: string; estimate: WorkshopEstimate }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const latest = latestVersionOf(estimate)
  const draft = useWorkshopEstimateVersion(latest?.status === 'DRAFT' ? latest.id : null)
  const { downloadingVersionId, download } = useStoredPdfDownload(estimate.estimate_number)
  const actions = useMemo(() => createWorkOrderEstimateActions(t), [t])
  const record: WorkOrderEstimateActionRecord = {
    orderId,
    orderStatus,
    isLocked: true,
    estimate,
    waitingCustomerTaskCount: 0,
  }
  const contextFor = (version: WorkshopEstimateVersionSummary | null): WorkOrderEstimateActionContext => ({
    navigate,
    page: { downloadEstimatePdf: () => (version ? void download(version) : undefined) },
  })
  // Cmd+K opens the order with `?action=`; the download is the only action of a reader.
  useRegistryActionParam(actions, record, contextFor(latestDownloadableEstimateVersion(estimate)), access)

  return (
    <ul className='divide-y'>
      {[...estimate.versions].reverse().map((version) => (
        <li
          key={version.id}
          id={`estimate-version-${version.version}`}
          data-testid={`estimate-version-${version.version}`}
          className='space-y-2 py-2 last:pb-0'
        >
          <VersionDetails version={version} total={<VersionTotal version={version} liveDraftTotal={draftPreviewState(draft.data).total} />} />
            {version.status !== 'DRAFT' && (
              <RegistryActionByIdButton
                definitions={actions}
                actionId={ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf}
                record={record}
                runContext={contextFor(version)}
                access={access}
                size='sm'
                variant='outline'
                showIcon={false}
                className={SIDE_ACTION}
                loading={downloadingVersionId === version.id}
                disabled={downloadingVersionId !== null}
              />
            )}
        </li>
      ))}
    </ul>
  )
}

/** The estimate of an order for members who read estimates but do not manage them: figures and versions (AUT-3896). */
export function EstimateReadOnlyCard({ orderId, orderStatus }: { orderId: string; orderStatus: string }) {
  const { t } = useTranslation('workshop')
  const { data: estimate, isError, error } = useWorkshopOrderEstimate(orderId)
  // Without an estimate there is nothing to read, so no empty card either.
  if (!estimate && !isError) return null
  return (
    <Card className='min-w-0 max-w-full'>
      <SideCardHeader title={t('estimateCard.title')} compact />
      <SideCardContent compact empty={false} className='space-y-2'>
        {estimate ? <p className='text-xs text-muted-foreground'>{estimate.estimate_number}</p> : null}
        {isError ? <EstimateLoadError error={error} /> : null}
        <EstimateCostFrame estimate={estimate ?? null} />
        {estimate ? <ReadOnlyVersions orderId={orderId} orderStatus={orderStatus} estimate={estimate} /> : null}
      </SideCardContent>
    </Card>
  )
}
