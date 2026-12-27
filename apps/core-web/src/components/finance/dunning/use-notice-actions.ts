import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { DunningNotice } from '@/api/dunning'
import { createDunningNoticeListActions, type NoticeContext } from '@/features/actions/dunning-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

/** Offers the actions of the listed notices in Cmd+K, and returns the same run context for the row buttons. */
export function useNoticeActions(notices: DunningNotice[] | undefined, handlers: NoticeContext): NoticeContext {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const openPdf = useStableRun(handlers.openPdf)
  const downloadPdf = useStableRun(handlers.downloadPdf)
  const markSent = useStableRun(handlers.markSent)
  const cancel = useStableRun(handlers.cancel)
  const context = useMemo(() => ({ openPdf, downloadPdf, markSent, cancel }), [openPdf, downloadPdf, markSent, cancel])
  const definitions = useMemo(() => createDunningNoticeListActions(t), [t])
  const record = useMemo(() => ({ notices: notices ?? [] }), [notices])
  usePublishPageActions(definitions, record, context, access)
  return context
}
