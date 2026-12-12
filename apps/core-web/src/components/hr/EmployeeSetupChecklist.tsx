import * as React from 'react'
import { useTranslation } from 'react-i18next'

/** Open setup steps shown in the detail sheet right after an employee was created. */
export function EmployeeSetupChecklist({ canLinkAccount }: { canLinkAccount: boolean }) {
  const { t } = useTranslation('hr')
  const titleId = React.useId()
  const steps = [
    t('employees.detailSheet.setup.schedule'),
    t('employees.detailSheet.setup.site'),
    ...(canLinkAccount ? [t('employees.detailSheet.setup.account')] : []),
  ]
  return (
    <section
      className='mb-4 rounded-lg border border-border bg-muted/40 px-4 py-3'
      data-testid='employee-setup-checklist'
      aria-labelledby={titleId}
    >
      <h3 id={titleId} className='m-0 text-sm font-semibold'>
        {t('employees.detailSheet.setup.title')}
      </h3>
      <ul className='mt-2 list-disc space-y-1 pl-5 text-sm'>
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
    </section>
  )
}
