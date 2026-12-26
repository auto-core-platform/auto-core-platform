import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage } from '@/lib/error-utils'

import { filledImportColumns, importColumnKeys } from './import-columns'
import type { ImportEntityTypeUi, ImportFieldDefinition } from './import-field-labels'
import { suggestColumnMapping } from './import-mapping-suggest'
import {
  assertImportUploadFileSize,
  IMPORT_DIRECT_UPLOAD_MAX_BYTES,
  usesDirectImportUpload,
} from './import-upload-limit'
import {
  convertImportCsvFileToUtf8,
  parseImportCsvFile,
  sha256HexFromFile,
} from './parse-import-csv-client'
import type { ImportCsvSelection } from './use-import-wizard-state'

const PREVIEW_ROW_LIMIT = 20

/** Parses the selected CSV file and suggests a column mapping for it. */
export function useImportCsvFile(params: {
  entityType: ImportEntityTypeUi
  fields: ImportFieldDefinition[]
}): { parseCsvFile: (file: File) => Promise<ImportCsvSelection | null> } {
  const { t } = useTranslation(['settings', 'common', 'errors'])

  const parseCsvFile = async (file: File): Promise<ImportCsvSelection | null> => {
    try {
      assertImportUploadFileSize(
        file,
        t('dataImport.upload.tooLarge', { max: IMPORT_DIRECT_UPLOAD_MAX_BYTES / (1024 * 1024) }),
      )
      const parsed = await parseImportCsvFile(file)
      const uploadFile = parsed.convertedFromWindows1252
        ? await convertImportCsvFileToUtf8(file)
        : file
      const fingerprint = usesDirectImportUpload(uploadFile)
        ? null
        : await sha256HexFromFile(uploadFile)
      const headers = importColumnKeys(parsed.headers)
      return {
        file: uploadFile,
        encodingConverted: parsed.convertedFromWindows1252,
        headers,
        filledColumns: filledImportColumns(headers, parsed.rows),
        previewRows: parsed.rows.slice(0, PREVIEW_ROW_LIMIT),
        fingerprint,
        mapping: suggestColumnMapping(headers, params.entityType, params.fields),
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('dataImport.toast.csvReadFailed')))
      return null
    }
  }

  return { parseCsvFile }
}
