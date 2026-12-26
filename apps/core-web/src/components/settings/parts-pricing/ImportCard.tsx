import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { usePartsPriceImport, type PartsPriceImportResult } from '@/api/parts-pricing'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

const FILES = [
  'parts_groups',
  'parts_price_lists',
  'parts_price_list_items',
  'parts_price_groups',
  'parts_price_rules',
  'parts',
  'customers',
] as const

function IssueList({ title, issues }: { title: string; issues: PartsPriceImportResult['errors'] }) {
  const { t } = useTranslation('settings')
  if (issues.length === 0) return null
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ul className="max-h-60 overflow-auto">
        {issues.map((issue, index) => (
          <li key={`${issue.file}-${issue.row}-${issue.reason}-${index}`}>
            {t('partsPricing.import.issue', {
              file: `${issue.file}.csv`,
              row: issue.row,
              reason: t(`partsPricing.import.codes.${issue.reason}`, { defaultValue: issue.reason }),
              value: issue.value,
            })}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ImportResult({ result }: { result: PartsPriceImportResult }) {
  const { t } = useTranslation('settings')
  return (
    <div role="status" className="space-y-2 text-sm" data-testid="parts-price-import-result">
      <p className="font-medium">
        {result.applied ? t('partsPricing.import.applied') : t('partsPricing.import.previewDone')}
      </p>
      <p>{t('partsPricing.import.counts', result.counts)}</p>
      <IssueList title={t('partsPricing.import.errors')} issues={result.errors} />
      <IssueList title={t('partsPricing.import.expired')} issues={result.expired_rules} />
      {result.overlaps.length > 0 ? (
        <div>
          <p className="font-medium">{t('partsPricing.import.overlaps')}</p>
          <ul>
            {result.overlaps.map((overlap) => (
              <li key={`${overlap.group_code}-${overlap.first_sequence}-${overlap.second_sequence}`}>
                {t('partsPricing.import.overlap', {
                  group: overlap.group_code.toUpperCase(),
                  first: overlap.first_sequence,
                  second: overlap.second_sequence,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.customers_per_group.map((row) => (
        <p key={row.group_code}>
          {t('partsPricing.import.customersPerGroup', { group: row.group_code.toUpperCase(), count: row.customer_count })}
        </p>
      ))}
    </div>
  )
}

/** Takes groups, rules and assignments over from CSV files: preview first, then apply. */
export function ImportCard() {
  const { t } = useTranslation('settings')
  const run = usePartsPriceImport()
  const [files, setFiles] = React.useState<Record<string, File>>({})
  const [result, setResult] = React.useState<PartsPriceImportResult | null>(null)
  const reasonId = React.useId()
  const chosen = Object.keys(files).length > 0
  const applicable = result !== null && !result.applied && result.errors.length === 0
  const reason = applicable ? null : t('partsPricing.import.previewFirst')

  const submit = async (apply: boolean) => {
    try {
      setResult(await run.mutateAsync({ files, apply }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('partsPricing.import.failed')))
    }
  }

  const choose = (name: string, file: File | undefined) => {
    const next = { ...files }
    if (file) next[name] = file
    else delete next[name]
    setFiles(next)
    setResult(null)
  }

  return (
    <Card data-testid="parts-price-import">
      <CardHeader>
        <CardTitle>{t('partsPricing.import.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {FILES.map((name) => (
            <div key={name} className="space-y-1">
              <Label htmlFor={`parts-import-${name}`}>{`${name}.csv`}</Label>
              <Input
                id={`parts-import-${name}`}
                type="file"
                accept=".csv,text/csv"
                className="h-11 sm:h-9"
                onChange={(event) => choose(name, event.target.files?.[0])}
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={!chosen || run.isPending} onClick={() => void submit(false)}>
            {t('partsPricing.import.preview')}
          </Button>
          <div>
            <Button
              type="button"
              className="min-h-11 sm:min-h-9"
              disabled={!applicable || run.isPending}
              aria-describedby={reason ? reasonId : undefined}
              onClick={() => void submit(true)}
            >
              {t('partsPricing.import.apply')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </div>
        {result ? <ImportResult result={result} /> : null}
      </CardContent>
    </Card>
  )
}
