import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import type { CustomFieldEntity, UpdateCustomFieldDefinitionPayload } from '@/api/custom-fields'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { UnprintableContent } from './use-custom-field-save-errors'

export type PrintChoice = NonNullable<UpdateCustomFieldDefinitionPayload['print_existing_values']>

const CHOICES: readonly PrintChoice[] = ['KEEP', 'CLEAR']

/** A vehicle field with stored values is made printable: they may be from an earlier owner. */
export function PrintChoiceQuestion({
  count,
  choice,
  onChoice,
}: {
  count: number
  choice: PrintChoice | null
  onChoice: (choice: PrintChoice) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <fieldset className="space-y-1 rounded-md border border-warning/40 bg-muted/50 p-3" data-testid="cf-print-choice">
      <legend className="sr-only">{t('customFields.print.legend')}</legend>
      <p role="alert" className="flex items-start gap-2 text-sm font-medium">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <span className="min-w-0">{t('customFields.print.existing', { count })}</span>
      </p>
      {CHOICES.map((value) => (
        <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input
            type="radio"
            name="cf-print-choice"
            className="h-4 w-4 accent-primary"
            checked={choice === value}
            onChange={() => onChoice(value)}
          />
          {t(`customFields.print.${value}`)}
        </label>
      ))}
    </fieldset>
  )
}

const RECORD_PATHS: Record<CustomFieldEntity, string> = {
  CUSTOMER: APP_ROUTE_PATHS.customerDetail,
  VEHICLE: APP_ROUTE_PATHS.vehicleDetail,
  WORKSHOP_ORDER: APP_ROUTE_PATHS.workshopOrderDetail,
}

/** The invoice PDF cannot render a character of the field: names the texts and links the records. */
export function UnprintableRecords({ content }: { content: UnprintableContent }) {
  const { t } = useTranslation('settings')
  const more = content.count - content.recordIds.length
  return (
    <div className="space-y-1 text-sm" data-testid="cf-print-unsupported">
      {content.texts.length > 0 && (
        <p>
          {t('customFields.print.unsupportedTexts', {
            texts: content.texts.map((text) => t(`customFields.print.texts.${text}`)).join(', '),
          })}
        </p>
      )}
      {content.recordIds.length > 0 && (
        <ul className="flex flex-wrap gap-x-3">
          {content.recordIds.map((id, index) => (
            <li key={id}>
              <Link
                className="inline-flex min-h-11 items-center underline"
                to={RECORD_PATHS[content.entity].replace(':id', id)}
                target="_blank"
                rel="noreferrer"
              >
                {t(`customFields.print.record.${content.entity}`, { number: index + 1 })}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="text-muted-foreground">{t('customFields.print.more', { count: more })}</p>}
    </div>
  )
}
