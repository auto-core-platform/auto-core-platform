import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchSignedDocumentUrl, useSignatureCommand, type SignatureCommand } from '@/api/estimate-signature'
import type { EstimateSignatureContext, EstimateSignatureRecord } from '@/features/actions/estimate-signature-actions'
import { describeSignatureError } from '@/features/workshop/estimate-signature-view'

type Page = NonNullable<EstimateSignatureContext['page']>

/** Opens the stored signed PDF in a new tab; the link is a short-lived read link from the API. */
async function openSignedPdf(requestId: string, onError: (error: unknown) => void) {
  try {
    window.open(await fetchSignedDocumentUrl(requestId), '_blank', 'noopener,noreferrer')
  } catch (error) {
    onError(error)
  }
}

/** The handlers behind the registry actions of the KVA signature section, and the state of its three dialogs. */
export function useEstimateSignatureHandlers(record: EstimateSignatureRecord) {
  const { t } = useTranslation('workshop')
  const command = useSignatureCommand()
  const [tabletOpen, setTabletOpen] = useState(false)
  const [linkRequestId, setLinkRequestId] = useState<string | null>(null)
  const [evidenceRequestId, setEvidenceRequestId] = useState<string | null>(null)
  const versionId = record.version?.id
  const requestId = record.request?.id

  const page = useMemo<Page>(() => {
    const run = async (input: SignatureCommand, successKey: string) => {
      try {
        await command.mutateAsync(input)
        toast.success(t(successKey as never))
      } catch (error) {
        toast.error(describeSignatureError(error, t))
      }
    }
    const create = (channel: 'LINK_EMAIL' | 'LINK_HANDOUT', successKey: string) =>
      versionId ? () => void run({ type: 'create', versionId, body: { channel } }, successKey) : undefined
    const onRequest = (type: 'refresh' | 'remind' | 'withdraw', successKey: string) =>
      requestId ? () => void run({ type, requestId }, successKey) : undefined
    return {
      openTablet: () => setTabletOpen(true),
      sendLinkEmail: create('LINK_EMAIL', 'estimateSignature.toast.linkEmailSent'),
      handOutLink: create('LINK_HANDOUT', 'estimateSignature.toast.handoutCreated'),
      showLink: requestId ? () => setLinkRequestId(requestId) : undefined,
      remind: onRequest('remind', 'estimateSignature.toast.reminded'),
      withdraw: onRequest('withdraw', 'estimateSignature.toast.withdrawn'),
      refresh: onRequest('refresh', 'estimateSignature.toast.refreshed'),
      resend: requestId ? () => void run({ type: 'replace', requestId, body: {} }, 'estimateSignature.toast.resent') : undefined,
      openSignedPdf: requestId
        ? () => void openSignedPdf(requestId, (error) => toast.error(describeSignatureError(error, t)))
        : undefined,
      openEvidence: requestId ? () => setEvidenceRequestId(requestId) : undefined,
    }
  }, [command, requestId, t, versionId])

  const sendToTablet = async (clientId: string) => {
    if (!versionId) return
    try {
      await command.mutateAsync({ type: 'create', versionId, body: { channel: 'TABLET', clientId } })
      setTabletOpen(false)
      toast.success(t('estimateSignature.toast.tabletSent'))
    } catch (error) {
      toast.error(describeSignatureError(error, t))
    }
  }

  return {
    page,
    busy: command.isPending,
    tabletOpen,
    closeTablet: () => setTabletOpen(false),
    sendToTablet,
    linkRequestId,
    closeLink: () => setLinkRequestId(null),
    evidenceRequestId,
    closeEvidence: () => setEvidenceRequestId(null),
  }
}
