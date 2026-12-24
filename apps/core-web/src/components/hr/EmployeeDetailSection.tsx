import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

type EmployeeDetailSectionProps = {
  id: string
  title: string
  dirty: boolean
  defaultOpen?: boolean
  /** Mount the content only on first opening, so it loads nothing before. */
  lazy?: boolean
  children: React.ReactNode
}

/** Collapsible block of the detail sheet. Content stays mounted while collapsed so drafts survive. */
export function EmployeeDetailSection({
  id,
  title,
  dirty,
  defaultOpen = false,
  lazy = false,
  children,
}: EmployeeDetailSectionProps) {
  const { t } = useTranslation('hr')
  const [open, setOpen] = React.useState(defaultOpen)
  const [opened, setOpened] = React.useState(defaultOpen)
  const panelId = `employee-section-${id}`

  return (
    <section className='rounded-lg border border-border' data-testid={`employee-section-${id}`}>
      <h3 className='m-0'>
        <button
          type='button'
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setOpen((current) => !current)
            setOpened(true)
          }}
          className='flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-4 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        >
          <span className='flex flex-wrap items-center gap-2'>
            {title}
            {dirty ? (
              <span
                className='rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground'
                data-testid={`employee-section-${id}-dirty`}
              >
                {t('employees.detailSheet.unsaved')}
              </span>
            ) : null}
          </span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </h3>
      <div id={panelId} hidden={!open} className='space-y-4 border-t border-border p-4'>
        {lazy && !opened ? null : children}
      </div>
    </section>
  )
}
