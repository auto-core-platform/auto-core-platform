import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import {
  fetchDunningPdf,
  useCancelDunningNotice,
  useDunningNotices,
  type DunningNotice,
  type DunningSubject,
} from '@/api/dunning'
import { useSideButton } from '@/components/document/use-side-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { triggerBlobDownload, openBlobInNewTab } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateShort } from '@/lib/format'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { cn, formatCurrency } from '@/lib/utils'
import { MarkSentDialog } from './mark-sent-dialog'
import { useNoticeActions } from './use-notice-actions'

const STATUS_VARIANT = { APPROVED: 'secondary', SENT: 'default', CANCELLED: 'outline' } as const

/** A box of its own on the dunning page and the customer page, a line in the side panel of an invoice. */
function useNoticeLook() {
  const { isSide, button } = useSideButton()
  return { button, rowClass: cn('space-y-2', isSide ? 'border-t pt-2' : 'rounded-lg border p-3') }
}

/** Notices of one invoice or customer, or the latest ones (page), with PDF, send and cancel. */
export function DunningNoticeList({ subject }: { subject?: DunningSubject }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const query = useDunningNotices(subject, true)
  const cancel = useCancelDunningNotice()
  const actions = createDunningActions(t)
  const [sending, setSending] = useState<DunningNotice | null>(null)
  const { rowClass, button } = useNoticeLook()

  const withPdf = async (notice: { id: string; noticeNumber: string }, onBlob: (blob: Blob) => void) => {
    try {
      const result = await fetchDunningPdf(notice.id, can(access, 'finance.dunning.approve'))
      if (result.status === 'ready') onBlob(result.blob)
      else toast.info(t('dunning.notices.pdfPending'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.notices.pdfFailed')))
    }
  }

  const context = useNoticeActions(query.data, {
    openPdf: (notice: { id: string; noticeNumber: string }) => void withPdf(notice, openBlobInNewTab),
    downloadPdf: (notice: { id: string; noticeNumber: string }) =>
      void withPdf(notice, (blob) => triggerBlobDownload(blob, `${notice.noticeNumber}.pdf`)),
    markSent: (notice: { id: string }) => setSending(query.data?.find((item) => item.id === notice.id) ?? null),
    cancel: async (notice: { id: string; noticeNumber: string }, reason: string) => {
      try {
        await cancel.mutateAsync({ id: notice.id, reason })
        toast.success(t('dunning.notices.cancelledToast', { number: notice.noticeNumber }))
      } catch (error) {
        toast.error(getErrorMessage(error, t('dunning.notices.cancelFailed')))
      }
    },
  })

  if (query.isPending) return <Skeleton className='h-24 w-full' />
  if (query.isError) {
    return (
      <div role='alert' className='space-y-2 text-sm'>
        <p>{t('dunning.notices.loadFailed')}</p>
        <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void query.refetch()}>
          {t('dunning.retry')}
        </Button>
      </div>
    )
  }
  if (query.data.length === 0) return <p className='text-sm text-muted-foreground'>{t('dunning.notices.empty')}</p>

  return (
    <>
      <ul className='space-y-2'>
        {query.data.map((notice) => (
          <li key={notice.id} className={rowClass} data-testid='dunning-notice'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='min-w-0'>
                <p className='font-medium'>
                  {notice.noticeNumber} · {t('dunning.level', { level: notice.level })}
                </p>
                <p className='text-sm text-muted-foreground'>
                  {notice.customerName} · {formatDateShort(notice.noticeDate)} · {formatCurrency(Number(notice.total), 'EUR')}
                </p>
                {notice.sentAt && notice.sentChannel ? (
                  <p className='text-xs text-muted-foreground'>
                    {t('dunning.notices.sentVia', {
                      date: formatDateShort(notice.sentAt),
                      channel: translateEnumWithGenericFallback('dunningSendChannel', notice.sentChannel),
                    })}
                  </p>
                ) : null}
                {notice.cancelReason ? (
                  <p className='text-xs text-muted-foreground'>{t('dunning.notices.reason', { reason: notice.cancelReason })}</p>
                ) : null}
              </div>
              <Badge variant={STATUS_VARIANT[notice.status]}>{t(`dunning.status.${notice.status}`)}</Badge>
            </div>
            <div className='flex flex-wrap gap-2'>
              <RegistryActionButton {...button} action={actions.openPdf} record={notice} runContext={context} access={access} />
              <RegistryActionButton {...button} action={actions.downloadPdf} record={notice} runContext={context} access={access} />
              <RegistryActionButton {...button} action={actions.markSent} record={notice} runContext={context} access={access} />
              <RegistryActionButton
                {...button}
                variant='outline'
                action={actions.cancelNotice}
                record={notice}
                runContext={context}
                access={access}
              />
            </div>
          </li>
        ))}
      </ul>
      {sending ? <MarkSentDialog notice={sending} onClose={() => setSending(null)} /> : null}
    </>
  )
}
