import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

export interface DocumentFact {
  /** Stable key. */
  id: string
  /** Translated label, e.g. "Im Haus seit". */
  label: string
  /** Translated, formatted value. */
  value: ReactNode
  /** Quiet addition behind the value, e.g. a phone number. */
  detail?: ReactNode
  /** Needed all the time: on a phone only these stay visible, the others and the details open with "Mehr". */
  important?: boolean
  testId?: string
}

export interface DocumentFactsBarProps {
  /** Only the facts that exist for the document; with none the bar renders nothing. */
  facts: readonly DocumentFact[]
  /** One optional secondary action at the end of the row. */
  action?: ReactNode
  /** Translated accessible name of the group. */
  label?: string
  className?: string
  /** Shows everything on a phone too, e.g. while the facts are being changed. */
  expanded?: boolean
}

/** Classes per place: one wrapping row, or on a phone label and value in two columns. */
const LOOK = {
  row: {
    frame: 'flex flex-wrap items-center justify-between gap-x-8 gap-y-2 px-4 py-2.5',
    list: 'flex min-w-0 flex-wrap items-baseline gap-x-8 gap-y-1',
    fact: 'flex min-w-0 flex-wrap items-baseline gap-x-2',
    label: '',
    content: 'break-words',
    value: 'contents',
    detail: '',
    action: 'shrink-0',
  },
  phone: {
    frame: 'relative px-3 pb-1',
    // A long label breaks, so that the value keeps its room beside the button.
    list: 'grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-3',
    // The label stands beside the first line of a long value.
    fact: 'group col-span-2 grid grid-cols-subgrid items-baseline',
    label: 'py-2 [overflow-wrap:anywhere] group-first:py-3',
    content: '[overflow-wrap:anywhere]',
    // A link or field brings its own height.
    value: 'py-2 group-first:py-3 has-[a,button,input]:py-0!',
    detail: '-mt-1 block pb-2',
    action: 'pb-3 pt-1',
  },
}

/** The first row leaves room for the button; "Weniger" is wider than "Mehr". */
const BESIDE_TOGGLE = { closed: 'group-first:pr-17', open: 'group-first:pr-24' }

function Fact({ fact, look, hidden, besideToggle }: { fact: DocumentFact; look: 'row' | 'phone'; hidden: boolean; besideToggle: keyof typeof BESIDE_TOGGLE | null }) {
  const place = LOOK[look]
  return (
    <div className={place.fact} hidden={hidden} data-testid={fact.testId}>
      <dt className={cn('text-muted-foreground', place.label)}>{fact.label}</dt>
      <dd className={cn('min-w-0 font-medium', place.content)}>
        <div className={cn(place.value, besideToggle && BESIDE_TOGGLE[besideToggle])}>{fact.value}</div>
        {fact.detail ? (
          <span className={cn('font-normal text-muted-foreground [overflow-wrap:anywhere]', place.detail)}>
            {look === 'row' ? ' · ' : null}
            {fact.detail}
          </span>
        ) : null}
      </dd>
    </div>
  )
}

/** The button that opens the facts, details and the action a phone leaves out at first. */
function useMoreFacts({ facts, action, expanded = false }: DocumentFactsBarProps) {
  const isNarrow = useIsBelowWidth(640)
  const [open, setOpen] = useState(false)
  // They stay open after a change, so the focus finds the button it came from.
  if (expanded && !open) setOpen(true)
  const phone = isNarrow && facts.some((fact) => fact.important)
  const hasMore = Boolean(action) || facts.some((fact) => !fact.important || fact.detail)
  return { phone, open, toggle: () => setOpen(!open), all: !phone || open, hasToggle: phone && hasMore && !expanded }
}

/**
 * One row of label/value facts directly under the header. Wraps on narrow screens. On a phone the lines of the record
 * come first: only the important facts show, and a button opens the rest. Both are one tree with the hidden parts still
 * in it, so an input in a fact keeps what is typed when the phone is turned. Semantic `<dl>`.
 */
export function DocumentFactsBar(props: DocumentFactsBarProps) {
  const { facts, action, label, className } = props
  const { t } = useTranslation('common')
  const id = useId()
  const { phone, open, toggle, all, hasToggle } = useMoreFacts(props)
  if (facts.length === 0 && !action) return null
  const look = phone ? 'phone' : 'row'
  return (
    <div role="group" aria-label={label} data-testid="document-facts" className={cn('min-w-0 rounded-lg border bg-card text-sm', LOOK[look].frame, !phone && className)}>
      <dl id={id} className={LOOK[look].list}>
        {facts.map((fact) => (
          <Fact key={fact.id} fact={all ? fact : { ...fact, detail: null }} look={look} hidden={!all && !fact.important} besideToggle={hasToggle ? (open ? 'open' : 'closed') : null} />
        ))}
      </dl>
      {action ? <div className={LOOK[look].action} hidden={!all}>{action}</div> : null}
      {hasToggle ? (
        <Button variant="ghost" className="absolute right-0 top-0 min-h-11 gap-1 px-3 text-muted-foreground" aria-expanded={open} aria-controls={id} data-action-exempt="ui-state" onClick={toggle}>
          {t(open ? 'recordPage.lessFacts' : 'recordPage.moreFacts')}
          <ChevronDown className={cn('size-4', open && 'rotate-180')} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  )
}
