import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { fetchReportPdf, useCashReport } from '@/api/cash-closing'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createClosingActions } from '@/features/actions/cash-closing-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { openDocumentInNewTab } from '@/lib/open-document'
import { CLOSING_DIALOG_CLASS } from './closing-dialog'
import { ClosingTotals, money, Rows } from './closing-summary'

/** AUT-4491: the intermediate report. Reading it changes nothing. */
export function ReportDialog({ siteId, registerId, access, onClose }: { siteId: string; registerId: string; access: Access; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const report = useCashReport(siteId, registerId, true)
  const print = async () => {
    try {
      await openDocumentInNewTab(() => fetchReportPdf(siteId, registerId), 'Zwischenbericht.pdf')
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashBook.failed')))
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={CLOSING_DIALOG_CLASS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('closing.report')}</DialogTitle>
        </DialogHeader>
        {report.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {getErrorMessage(report.error, t('cashBook.failed'))}
          </p>
        ) : null}
        {report.data ? (
          <>
            <Rows
              rows={[
                [t('closing.opening'), money(report.data.openingCash)],
                [t('closing.expected'), money(report.data.expectedCash)],
              ]}
            />
            <ClosingTotals totals={report.data.totals} />
            <RegistryActionButton
              action={actions.printReport}
              record={report.data}
              runContext={{ run: () => void print() }}
              access={access}
              className="min-h-11"
            />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
