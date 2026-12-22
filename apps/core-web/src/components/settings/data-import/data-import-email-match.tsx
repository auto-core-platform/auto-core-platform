import { useTranslation } from 'react-i18next'

import type { ImportJobRow } from '@/api/imports'

import { readImportRowNameInfo } from './import-email-match'

export type SameCustomerChoice = {
  rowNumbers: number[]
  onChange: (rowNo: number, sameCustomer: boolean) => void
  /** False when the import leaves the names of existing customers as they are. */
  renames: boolean
}

type ChoiceProps = {
  rowNo: number
  choice: SameCustomerChoice
}

/** "Own customer" (default) or "same customer" for a row that shares another person's e-mail. */
function SameCustomerRadios({ rowNo, choice }: ChoiceProps) {
  const { t } = useTranslation(['settings'])
  const same = choice.rowNumbers.includes(rowNo)
  const options = [
    { value: false, label: t('dataImport.dryRun.emailMatch.own') },
    { value: true, label: t('dataImport.dryRun.emailMatch.same') },
  ]
  return (
    <fieldset className="flex flex-wrap gap-x-4">
      <legend className="sr-only">{t('dataImport.dryRun.emailMatch.legend', { row: rowNo })}</legend>
      {options.map((option) => (
        <label key={String(option.value)} className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="radio"
            name={`same-customer-${rowNo}`}
            className="size-4"
            checked={same === option.value}
            onChange={() => choice.onChange(rowNo, option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  )
}

/** Shared e-mail hint, the choice for it and the old and new name of a renamed customer. */
export function DataImportRowNameInfo(props: { row: ImportJobRow; choice?: SameCustomerChoice }) {
  const { t } = useTranslation(['settings'])
  const { emailMatch, nameChange } = readImportRowNameInfo(props.row)
  const choice = emailMatch?.selectable ? props.choice : undefined
  const renames = !emailMatch?.selectable || props.choice?.renames === true

  return (
    <>
      {emailMatch ? (
        <div data-testid={`dry-run-email-match-${props.row.row_no}`}>
          <p>
            {emailMatch.externalId
              ? t('dataImport.dryRun.emailMatch.inUseWithId', {
                  name: emailMatch.name,
                  id: emailMatch.externalId,
                })
              : t('dataImport.dryRun.emailMatch.inUse', { name: emailMatch.name })}
          </p>
          {choice ? (
            <SameCustomerRadios rowNo={props.row.row_no} choice={choice} />
          ) : (
            <p>{t('dataImport.dryRun.emailMatch.withoutEmail')}</p>
          )}
        </div>
      ) : null}
      {nameChange ? (
        <p data-testid={`dry-run-name-change-${props.row.row_no}`}>
          {emailMatch?.selectable
            ? t(
                renames
                  ? 'dataImport.dryRun.emailMatch.sameRenames'
                  : 'dataImport.dryRun.emailMatch.sameKeeps',
                nameChange,
              )
            : t('dataImport.dryRun.emailMatch.rename', nameChange)}
        </p>
      ) : null}
    </>
  )
}
