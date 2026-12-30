import { useId, type ReactNode } from 'react'
import { ArrowLeft, ChevronDown, FileText, Loader2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { DocumentFactsBar, type DocumentFact } from '@/components/document/DocumentFactsBar'
import { DocumentMoreMenu, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { DocumentNotices, type DocumentNotice } from '@/components/document/DocumentNotices'
import { DocumentPageLayout } from '@/components/document/DocumentPageLayout'
import { DocumentTotalsBar } from '@/components/document/DocumentTotalsBar'
import { useMainActionShortcut } from '@/components/document/use-main-action-shortcut'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { CardPlaceContext, cn } from '@/lib/utils'
import { LiveTotalsContext, useLiveTotals, useTotalsStore, type PageTotals } from './live-totals'
import { pageReasonId, placePageActions, type PageAction } from './page-actions'

export type PageFact = DocumentFact & {
  /** The record behind the value. Without the right to read it, the page leaves it out. */
  to?: string | null
}

export interface RecordPageProps {
  back: { to: string; label: string }
  title: ReactNode
  /** Status badge. With steps in `actions` (place `status`) it opens their menu. */
  status?: ReactNode
  /** Translated name of the status menu. Name the state in it ("Status: Entwurf, ändern"), because a screen reader reads this instead of the badge. */
  statusLabel?: string
  /** Further badges behind the status. */
  badges?: ReactNode
  /** Save state, left of the menus. */
  saveState?: ReactNode
  /** Every step of the page in one list; the frame puts each one in its place. */
  actions?: readonly PageAction[]
  /** Under the entries of the documents menu, e.g. the scanner code of the record. */
  documentsExtra?: ReactNode
  /** Own main button, where one entry is not enough (e.g. a split button). Without a step the button is `null`; in the bar the reason then stands there alone. */
  mainAction?: {
    /** `reasonId`: goes to `aria-describedby` of the button while there is a reason. */
    button: (reasonId: string | undefined) => ReactNode
    reason?: string | null
    /** The button waits for unsaved input. */
    pending?: boolean
  }
  /** How to save unsaved input now, or null when there is none: Ctrl+Enter then saves before it runs a `pending` main step. */
  unsaved?: () => (() => Promise<unknown>) | null | undefined
  /** Who, what, until when. Empty values are left out. */
  facts?: readonly (PageFact | null | false | undefined)[]
  /** Own facts bar, for a page whose facts are edited in place. */
  factsBar?: ReactNode
  notices?: readonly DocumentNotice[]
  /** The notices in full, behind "Details". */
  noticeDetails?: ReactNode
  /** Beside the main column: cards become the lines of one panel. A list gives one panel per entry, the most urgent first; keep an entry that is empty now as `null`, so the others keep what is typed in them. */
  side?: ReactNode | readonly ReactNode[]
  sideLabel?: string
  /**
   * With totals the page is a document: they stay at the bottom together with the main action. `live`: an editor inside
   * the page knows them only while typing and hands them over with `useReportTotals`.
   */
  totals?: PageTotals | 'live'
  children: ReactNode
}

function StatusSlot({ status, label, entries }: { status: ReactNode; label?: string; entries: MenuEntry[] }) {
  const { t } = useTranslation('common')
  if (entries.length === 0) return status
  return (
    <DocumentMoreMenu
      entries={entries}
      label={label ?? t('recordPage.changeStatus')}
      align="start"
      triggerClassName="h-auto min-h-8 w-auto gap-1 px-1 pointer-coarse:min-h-11"
      trigger={<>{status}<ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" /></>}
    />
  )
}

/** Buttons of the title line are as high as its main button; the look is that of an outline button. */
const HEADER_MENU = 'h-9 border border-input bg-background shadow-sm max-sm:min-h-11'

/** Labelled menu of the header. */
function LabelMenu({ entries, label, icon: Icon, below }: { entries: MenuEntry[]; label: string; icon: typeof FileText; below?: ReactNode }) {
  return (
    <DocumentMoreMenu
      entries={entries}
      label={label}
      below={below}
      triggerClassName={cn(HEADER_MENU, 'w-auto gap-2 px-4')}
      trigger={<><Icon className="size-4" aria-hidden="true" />{label}</>}
    />
  )
}

const STEP_LOOK = {
  main: { className: 'max-sm:min-h-11' },
  menu: { variant: 'outline', className: 'max-sm:min-h-11' },
} as const

/** Buttons of the bar, one size on every page. On a phone the bar itself makes them higher. */
const BAR_STEPS = 'flex flex-wrap items-center justify-end gap-2 md:[&_:is(a,button)]:h-10 md:[&_:is(a,button)]:px-5 md:pointer-fine:[&_:is(a,button)]:min-h-0'

/** `menu`: a button that stands in the place of a menu. */
function StepButton({ action, reasonId, look }: { action: PageAction; reasonId?: string; look: keyof typeof STEP_LOOK }) {
  const Icon = action.loading ? Loader2 : action.icon
  if (action.href && !action.disabled) {
    return (
      <Button {...STEP_LOOK[look]} asChild>
        <Link to={action.href} data-action-id={action.id}>
          {Icon ? <Icon className="size-4" aria-hidden="true" /> : null}
          {action.label}
        </Link>
      </Button>
    )
  }
  return (
    <Button {...STEP_LOOK[look]} type="button" data-action-id={action.id} disabled={action.disabled} aria-busy={action.loading} aria-describedby={reasonId ? disabledReasonDescribedBy(reasonId, action.reason) : undefined} onClick={action.run}>
      {Icon ? <Icon className={action.loading ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" /> : null}
      {action.label}
    </Button>
  )
}

/** One document needs no menu: it is a button with its own name. */
function DocumentsSlot({ entries, extra }: { entries: PageAction[]; extra?: ReactNode }) {
  const { t } = useTranslation('common')
  const [only, second] = entries
  if (only && !second && !extra && !only.reason) return <StepButton action={only} look="menu" />
  return <LabelMenu entries={entries} label={t('recordPage.documents')} icon={FileText} below={extra} />
}

/** The menus of the title line; reasons that steps want to be seen stand below them. With several, each one names its step. */
function HeaderSteps({ reasons, children }: { reasons: readonly PageAction[]; children: ReactNode }) {
  if (reasons.length === 0) return children
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">{children}</div>
      {reasons.map(({ id, label, reason }) => (
        <DisabledReason key={id} id={pageReasonId(id)} reason={reasons.length > 1 ? `${label}: ${reason}` : reason} />
      ))}
    </div>
  )
}

/** The main action with Ctrl+Enter. In the title line its reason stands below it; in the bar the bar shows it. */
function MainSlot({ children, reason, pending, unsaved }: { children: ReactNode; reason?: { id: string; text: string | null | undefined }; pending?: boolean; unsaved: RecordPageProps['unsaved'] }) {
  const ref = useMainActionShortcut({ pending, unsaved })
  return (
    <div className="flex flex-col items-end gap-1">
      <div ref={ref} className="flex flex-wrap items-center gap-2" data-testid="page-main-action">{children}</div>
      {reason ? <DisabledReason id={reason.id} reason={reason.text} /> : null}
    </div>
  )
}

const isFact = (fact: PageFact | null | false | undefined): fact is PageFact => Boolean(fact)

/** With a link the test id stands on the link. */
const linked = ({ to, testId, ...fact }: PageFact): DocumentFact =>
  to ? { ...fact, value: <Link to={to} data-testid={testId} className="text-primary hover:underline max-sm:inline-block max-sm:py-3 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{fact.value}</Link> } : { ...fact, testId }

/** The side column as one card with a line per subject. Cards inside lose their frame by their place, not by a switch. */
function SidePanel({ alone, children }: { alone: boolean; children: ReactNode }) {
  return (
    <CardPlaceContext value="side">
      <div className={cn('min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs empty:hidden [&>*+*]:border-t! [&>*+*]:border-border! [&>p]:px-4 [&>p]:py-2', alone && 'col-span-full')} data-testid="document-side-panel">
        {children}
      </div>
    </CardPlaceContext>
  )
}

type HeaderProps = Pick<RecordPageProps, 'back' | 'title' | 'status' | 'statusLabel' | 'badges' | 'saveState' | 'documentsExtra'> & {
  placed: ReturnType<typeof placePageActions>
  /** The main step, unless it stands in the bar at the bottom. */
  main: ReactNode
}

function BackLink({ to, label }: RecordPageProps['back']) {
  return (
    <Button variant="ghost" size="icon" className="max-sm:-ml-2 max-sm:min-h-11 max-sm:min-w-11" asChild>
      <Link to={to} aria-label={label}><ArrowLeft className="size-4" aria-hidden="true" /></Link>
    </Button>
  )
}

/** On a phone one row: way back, number, state and one menu with every other step. The lines of the record come right after. */
function PhoneHeader({ back, title, status, statusLabel, badges, saveState, documentsExtra, placed, main }: HeaderProps) {
  const { t } = useTranslation('common')
  const groups = [{ label: t('recordPage.create'), entries: placed.create }, { label: t('recordPage.documents'), entries: placed.documents }]
  return (
    <PageHeader
      record
      className="mb-0 gap-2"
      leading={<BackLink {...back} />}
      title={title}
      badge={<><StatusSlot status={status} label={statusLabel} entries={placed.status} />{badges}{saveState}</>}
      corner={<DocumentMoreMenu entries={placed.more} groups={groups} below={documentsExtra} />}
      actions={main || placed.reasons.length > 0 ? <HeaderSteps reasons={placed.reasons}>{main}</HeaderSteps> : null}
    />
  )
}

function RecordHeader(props: HeaderProps) {
  const { t } = useTranslation('common')
  const { back, placed } = props
  const phone = useIsBelowWidth(640)
  if (phone) return <PhoneHeader {...props} />
  return (
    <PageHeader
      record
      className="mb-0 gap-2"
      leading={<BackLink {...back} />}
      title={props.title}
      badge={<><StatusSlot status={props.status} label={props.statusLabel} entries={placed.status} />{props.badges}</>}
      actions={
        <>
          {props.saveState}
          <HeaderSteps reasons={placed.reasons}>
            <DocumentsSlot entries={placed.documents} extra={props.documentsExtra} />
            <LabelMenu entries={placed.create} label={t('recordPage.create')} icon={Plus} />
            <DocumentMoreMenu entries={placed.more} triggerClassName={cn(HEADER_MENU, 'w-9 max-sm:min-w-11')} />
            {props.main}
          </HeaderSteps>
        </>
      }
    />
  )
}

/** The bar at the end of the window, also below a short document: 3rem app header, gap and breadcrumb stand above the page. A phone has no breadcrumb, but the navigation below. */
const WITH_BAR = '-mb-4 max-sm:min-h-[calc(100svh-3.5rem-var(--phone-nav-h))] md:-mb-6 md:min-h-[calc(100svh-6.75rem)] md:gap-3'

function sidePanels(side: RecordPageProps['side']) {
  const panels = Array.isArray(side) ? (side as readonly ReactNode[]) : [side as ReactNode]
  // Without a panel the main column takes the whole width.
  if (!panels.some(Boolean)) return undefined
  // An empty entry keeps its number, so that the cards after it keep what is typed in them.
  return panels.map((panel, index) => (panel ? <SidePanel key={index} alone={panels.filter(Boolean).length === 1}>{panel}</SidePanel> : null))
}

/** The button that comes next with the reason why it is blocked: the caller decides where both stand. */
function useMainStep(props: RecordPageProps, { main: action, beside }: ReturnType<typeof placePageActions>) {
  const id = useId()
  const own = props.mainAction
  const step = own ?? action
  const text = step?.reason ?? beside?.reason
  const button = own ? own.button(own.reason ? id : undefined) : action ? <StepButton action={action} reasonId={id} look="main" /> : null
  // One reason shows; a button is described by it only when it is its own.
  return { button, pending: step?.pending, reason: { id, text }, besideReasonId: step?.reason ? undefined : id }
}

/** Totals with the quiet and the main button. Draws alone again while an editor reports its amounts. */
function PageBar({ totals, store, beside, besideReasonId, main, reason }: { totals: PageTotals | 'live'; store: ReturnType<typeof useTotalsStore>; beside: PageAction | undefined; besideReasonId: string | undefined; main: ReactNode; reason: { id: string; text: string | null | undefined } }) {
  const reported = useLiveTotals(store)
  const amounts = totals === 'live' ? reported : totals
  if (!amounts) return null
  const steps = beside || main ? <div className={BAR_STEPS}>{beside ? <StepButton action={beside} reasonId={besideReasonId} look="menu" /> : null}{main}</div> : null
  return <DocumentTotalsBar compactOnPhone className="mt-auto" {...amounts} primaryAction={steps} disabledReason={reason} />
}

/**
 * The one frame of every page that shows a record: title with status, facts, one line of notices, the work in the main
 * column, everything else beside it. A page passes data and steps; places, sizes, gaps and phone layout are decided here.
 */
export function RecordPage(props: RecordPageProps) {
  const { totals } = props
  const hasRoomBeside = !useIsBelowWidth()
  const placed = placePageActions(props.actions ?? [], { hasOwnMain: Boolean(props.mainAction), hasBeside: Boolean(totals) && hasRoomBeside })
  const { button, pending, reason, besideReasonId } = useMainStep(props, placed)
  const store = useTotalsStore()
  const main = button ? <MainSlot reason={totals ? undefined : reason} pending={pending} unsaved={props.unsaved}>{button}</MainSlot> : null
  const facts = (props.facts ?? []).filter(isFact).map(linked)
  return (
    <LiveTotalsContext value={store}>
      <DocumentPageLayout
        wideMain
        className={cn('max-sm:gap-3', totals ? WITH_BAR : 'md:gap-3')}
        header={<RecordHeader {...props} placed={placed} main={totals ? null : main} />}
        facts={props.factsBar ?? <DocumentFactsBar facts={facts} />}
        notices={<DocumentNotices notices={props.notices ?? []} details={props.noticeDetails} />}
        aside={sidePanels(props.side)}
        asideLabel={props.sideLabel}
        footer={totals ? <PageBar totals={totals} store={store} beside={placed.beside} besideReasonId={besideReasonId} main={main} reason={reason} /> : undefined}
      >
        <CardPlaceContext value="main">{props.children}</CardPlaceContext>
      </DocumentPageLayout>
    </LiveTotalsContext>
  )
}
