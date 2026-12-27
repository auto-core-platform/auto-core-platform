import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useGermanExports,
  useResendClosing,
  type GermanClosingTransfer,
  type GermanExportFile,
} from '@/api/cash-register-exports'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'

function RefusedClosing({ siteId, closing }: { siteId: string; closing: GermanClosingTransfer }) {
  const { t } = useTranslation('settings')
  const canManage = can(useAccess(), 'cash_register.manage')
  const resend = useResendClosing(siteId)
  const run = () =>
    resend.mutate(closing.closingId, {
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.taxExport.resendFailed'))),
    })
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 break-words text-destructive">
        {t('cashRegisters.taxExport.refused', {
          number: closing.number,
          register: closing.registerName,
          date: formatDate(closing.businessDay),
          reason: closing.error,
        })}
      </p>
      {canManage ? (
        <Button type="button" variant="outline" className="min-h-11" disabled={resend.isPending} onClick={run}>
          {t('cashRegisters.taxExport.resend')}
        </Button>
      ) : null}
    </li>
  )
}

/** Automatic files (month, end of a TSE) that could not be archived. */
const failedArchives = (files: GermanExportFile[]) =>
  files.filter((file) => file.month !== null && file.state !== 'READY' && file.failure)

/** What has not reached the export service or the archive yet; nothing while all is well. */
export function GermanExportWarnings({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const { data } = useGermanExports(siteId, true)
  if (!data) return null
  const refused = data.closings.filter((closing) => closing.state === 'ERROR')
  const stuck = data.closings.filter((closing) => closing.state !== 'ERROR' && closing.error)
  const archives = failedArchives(data.files)
  if (refused.length + stuck.length + archives.length === 0) return null
  return (
    <ul role="alert" className="space-y-2 rounded-lg border border-destructive p-4 text-sm">
      {refused.map((closing) => (
        <RefusedClosing key={closing.closingId} siteId={siteId} closing={closing} />
      ))}
      {stuck.length > 0 ? (
        <li className="text-destructive">{t('cashRegisters.taxExport.stuck', { count: stuck.length })}</li>
      ) : null}
      {archives.map((file) => (
        <li key={file.id} className="text-destructive">
          {t('cashRegisters.taxExport.archiveFailed', {
            kind: t(`cashRegisters.taxExport.kind.${file.kind}`),
            reason: t(`cashRegisters.taxExport.failure.${file.failure!}`),
          })}
        </li>
      ))}
    </ul>
  )
}
