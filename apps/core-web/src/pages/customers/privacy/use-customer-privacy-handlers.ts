import type { TFunction } from 'i18next'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchPrivacyDocument, usePrivacyCommand, type PrivacyCommand, type PrivacyDocument } from '@/api/customer-privacy-declarations'
import { fetchSignedDocumentUrl } from '@/api/estimate-signature'
import type { CustomerPrivacyContext, CustomerPrivacyRecord } from '@/features/actions/customer-privacy-actions'
import { openPrivacyRequest } from '@/features/actions/customer-privacy-actions'
import { openDocumentInNewTab } from '@/lib/open-document'
import { describePrivacyError } from './privacy-declaration-view'
import { useBlockReminder } from '../advertising-block/use-block-reminder'

type Page = NonNullable<CustomerPrivacyContext['page']>

/** Opens the stored signed PDF in a new tab; the link is a short-lived read link from the API. */
export function openSignedPrivacyPdf(signedRequestId: string, t: TFunction<'customers'>) {
  void fetchSignedDocumentUrl(signedRequestId).then(
    (url) => window.open(url, '_blank', 'noopener,noreferrer'),
    (error: unknown) => toast.error(describePrivacyError(error, t)),
  )
}

/** Opens the printable declaration or a stored paper signature. */
export function openPrivacyDocument(customerId: string, document: PrivacyDocument, t: TFunction<'customers'>) {
  const fileName = document.kind === 'template' ? 'Datenschutzerklaerung.pdf' : 'Papierunterschrift'
  void openDocumentInNewTab(() => fetchPrivacyDocument(customerId, document), fileName).catch((error: unknown) =>
    toast.error(describePrivacyError(error, t)),
  )
}

/** The handlers behind the registry actions of the privacy declaration card, and the state of its dialogs. */
export function useCustomerPrivacyHandlers(record: CustomerPrivacyRecord) {
  const { t } = useTranslation('customers')
  const { customerId } = record
  const controllerId = record.state.controllerLegalEntityId
  const command = usePrivacyCommand(customerId)
  const remindOfBlock = useBlockReminder(customerId)
  const [tabletOpen, setTabletOpen] = useState(false)
  const [linkRequestId, setLinkRequestId] = useState<string | null>(null)
  const [paperOpen, setPaperOpen] = useState(false)
  const requestId = openPrivacyRequest(record.state)?.id

  const page = useMemo<Page>(() => {
    const run = async (input: PrivacyCommand, successKey: string) => {
      try {
        await command.mutateAsync(input)
        toast.success(t(successKey as never))
      } catch (error) {
        toast.error(describePrivacyError(error, t))
      }
    }
    const create = (channel: 'LINK_EMAIL' | 'LINK_HANDOUT', successKey: string) => () =>
      void run({ type: 'create', customerId, body: { controllerLegalEntityId: controllerId, channel } }, successKey)
    const onRequest = (type: 'refresh' | 'withdraw', successKey: string) =>
      requestId ? () => void run({ type, requestId }, successKey) : undefined
    return {
      openTablet: () => setTabletOpen(true),
      sendLinkEmail: create('LINK_EMAIL', 'privacy.toast.linkEmailSent'),
      handOutLink: create('LINK_HANDOUT', 'privacy.toast.handoutCreated'),
      showLink: requestId ? () => setLinkRequestId(requestId) : undefined,
      refresh: onRequest('refresh', 'privacy.toast.refreshed'),
      withdraw: onRequest('withdraw', 'privacy.toast.withdrawn'),
      openSignedPdf: (signedRequestId: string) => openSignedPrivacyPdf(signedRequestId, t),
      printTemplate: () => openPrivacyDocument(customerId, { kind: 'template', controllerId }, t),
      openPaper: () => setPaperOpen(true),
      openPaperProof: (receiptId: string) => openPrivacyDocument(customerId, { kind: 'paper', receiptId }, t),
    }
  }, [command, controllerId, customerId, requestId, t])

  const sendToTablet = async (clientId: string) => {
    try {
      await command.mutateAsync({
        type: 'create',
        customerId,
        body: { controllerLegalEntityId: controllerId, channel: 'TABLET', clientId },
      })
      setTabletOpen(false)
      toast.success(t('privacy.toast.tabletSent'))
    } catch (error) {
      toast.error(describePrivacyError(error, t))
    }
  }

  const savePaper = async (body: FormData) => {
    try {
      await command.mutateAsync({ type: 'paper', customerId, body })
      setPaperOpen(false)
      toast.success(t('privacy.toast.paperSaved'))
      // Only a ticked box records a consent; a paper with none changes nothing about a block.
      if (body.has('granted')) remindOfBlock()
    } catch (error) {
      toast.error(describePrivacyError(error, t))
    }
  }

  return {
    page,
    paperOpen,
    closePaper: () => setPaperOpen(false),
    savePaper,
    busy: command.isPending,
    tabletOpen,
    closeTablet: () => setTabletOpen(false),
    sendToTablet,
    linkRequestId,
    closeLink: () => setLinkRequestId(null),
  }
}
