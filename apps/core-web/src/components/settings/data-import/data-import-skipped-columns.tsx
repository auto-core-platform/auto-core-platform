import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { formatImportColumn } from './import-columns'

/** Names the columns with content that the import leaves out. */
export function DataImportSkippedColumns({ columns }: { columns: string[] }) {
  const { t } = useTranslation(['settings', 'common'])
  if (columns.length === 0) return null

  return (
    <p className="flex items-start gap-2 text-sm font-medium" role="status">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 break-words">
        {t('dataImport.mapping.skipped', {
          count: columns.length,
          columns: columns.map((column) => formatImportColumn(column, t)).join(', '),
        })}
      </span>
    </p>
  )
}
