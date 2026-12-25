import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { formatImportColumn, reusedImportColumns } from './import-columns'
import { formatFieldLabel, type ImportEntityTypeUi, type ImportFieldDefinition } from './import-field-labels'

export type DataImportMappingTableProps = {
  entityType: ImportEntityTypeUi
  fields: ImportFieldDefinition[]
  mapping: Record<string, string>
  csvHeaders: string[]
  onMappingChange: (fieldKey: string, csvColumn: string) => void
}

/** Maps the import fields of the entity to the columns of the uploaded CSV. */
export function DataImportMappingTable(props: DataImportMappingTableProps) {
  const { t } = useTranslation(['settings', 'common'])
  const reused = reusedImportColumns(props.mapping)

  return (
    <div className="overflow-x-auto border rounded-md">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('dataImport.mapping.acpField')}</TableHead>
            <TableHead>{t('dataImport.mapping.csvColumn')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.fields.map((field) => {
            const label = formatFieldLabel(props.entityType, field)
            const reusedId = reused.has(props.mapping[field.key] ?? '')
              ? `import-reused-${field.key}`
              : undefined
            return (
              <TableRow key={field.key}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span>{label}</span>
                    {field.required ? (
                      <Badge variant="destructive" className="text-xs">
                        {t('dataImport.mapping.required')}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <Select
                    value={props.mapping[field.key] ?? '__none__'}
                    onValueChange={(value) =>
                      props.onMappingChange(field.key, value === '__none__' ? '' : value)
                    }
                  >
                    <SelectTrigger
                      aria-label={t('dataImport.mapping.mapAria', { field: label })}
                      aria-describedby={reusedId}
                      className="h-auto min-h-10 text-left [&>span]:line-clamp-2"
                    >
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">—</SelectItem>
                      {props.csvHeaders.map((header) => (
                        <SelectItem key={header} value={header}>
                          {formatImportColumn(header, t)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {reusedId ? (
                    <p id={reusedId} className="mt-1 text-xs text-destructive">
                      {t('dataImport.mapping.reused')}
                    </p>
                  ) : null}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
