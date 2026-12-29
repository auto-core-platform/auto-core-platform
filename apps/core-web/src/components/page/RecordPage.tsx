import { useId, type ReactNode } from 'react'
import { ArrowLeft, ChevronDown, FileText, Loader2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { DocumentFactsBar, type DocumentFact } from '@/components/document/DocumentFactsBar'
import { DocumentMoreMenu, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { DocumentNotices, type DocumentNotice } from '@/components/document/DocumentNotices'
import { DocumentPageLayout } from '@/components/document/DocumentPageLayout'
import { DocumentTotalsBar, type DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'
import { useMainActionShortcut } from '@/components/document/use-main-action-shortcut'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { CardPlaceContext } from '@/lib/utils'
import { placePageActions, type PageAction } from './page-actions'

export type PageFact = DocumentFact & {
  /** The record behind the value. Without the right to read it, the page leaves it out. */
  to?: string | null
}

export interface RecordPageProps {
  back: { to: string; label: string }
  title: ReactNode
  /** Status badge. With steps in `actions` (place `status`) it opens their menu. */
  status?: ReactNode
  /** Translated name of the status menu; "Status ändern" without it. */
  statusLabel?: string
  /** Further badges behind the status. */
  badges?: ReactNode
  /** Save state, left of the menus. */
  saveState?: ReactNode
  /** Every step of the page in one list; the frame puts each one in its place. */
  actions?: readonly PageAction[]
  /** Own main button, where one entry is not enough (e.g. a split button). */
  mainAction?: ReactNode
  /** Who, what, until when. Empty values are left out. */
  facts?: readonly (PageFact | null | false | undefined)[]
  /** Own facts bar, for a page whose facts are edited in place. */
  factsBar?: ReactNode
  notices?: readonly DocumentNotice[]
  /** The notices in full, behind "Details". */
  noticeDetails?: ReactNode
  /** Beside the main column: cards become the lines of one panel. A list gives one panel per entry, the most urgent first. */
  side?: ReactNode | readonly ReactNode[]
  sideLabel?: string
  /** With totals the page is a document: they stay at the bottom together with the main action. */
  totals?: Omit<DocumentTotalsBarProps, 'primaryAction'>
  /** Own bar at the bottom, for an editor that knows its totals only while typing. It brings its main button itself; a step with place `main` then stands in "⋯". */
  footer?: ReactNode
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

/** Labelled menu of the header; the look is that of an outline button. */
function LabelMenu({ entries, label, icon: Icon }: { entries: MenuEntry[]; label: string; icon: typeof FileText }) {
  return (
    <DocumentMoreMenu
      entries={entries}
      label={label}
      triggerClassName="h-10 w-auto gap-2 border bg-card px-4 shadow-xs max-sm:min-h-11"
      trigger={<><Icon className="size-4" aria-hidden="true" />{label}</>}
    />
  )
}

function MainButton({ action, reasonId }: { action: PageAction; reasonId: string }) {
  const Icon = action.loading ? Loader2 : action.icon
  if (action.href) {
    return (
      <Button className="max-sm:min-h-11" asChild>
        <Link to={action.href} data-action-id={action.id}>
          {Icon ? <Icon className="size-4" aria-hidden="true" /> : null}
          {action.label}
        </Link>
      </Button>
    )
  }
  return (
    <Button type="button" data-action-id={action.id} disabled={action.disabled} aria-busy={action.loading} aria-describedby={disabledReasonDescribedBy(reasonId, action.reason)} onClick={action.run} className="max-sm:min-h-11">
      {Icon ? <Icon className={action.loading ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" /> : null}
      {action.label}
    </Button>
  )
}

/** The main action with Ctrl+Enter. In the title line its reason stands below it; in the bar the bar shows it. */
function MainSlot({ children, reason }: { children: ReactNode; reason?: { id: string; text: string | null | undefined } }) {
  const ref = useMainActionShortcut()
  return (
    <div className="flex flex-col items-end gap-1">
      <div ref={ref} className="flex flex-wrap items-center gap-2" data-testid="page-main-action">{children}</div>
      {reason ? <DisabledReason id={reason.id} reason={reason.text} /> : null}
    </div>
  )
}

const isFact = (fact: PageFact | null | false | undefined): fact is PageFact => Boolean(fact)

const linked = ({ to, ...fact }: PageFact): DocumentFact =>
  to ? { ...fact, value: <Link to={to} className="text-primary hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{fact.value}</Link> } : fact

/** The side column as one card with a line per subject. Cards inside lose their frame by their place, not by a switch. */
function SidePanel({ children }: { children: ReactNode }) {
  return (
    <CardPlaceContext value="side">
      <div className="col-span-full min-w-0 overflow-hidden [&>*+*]:border-t! [&>*+*]:border-border! rounded-xl border bg-card shadow-xs empty:hidden" data-testid="document-side-panel">
        {children}
      </div>
    </CardPlaceContext>
  )
}

type HeaderProps = Pick<RecordPageProps, 'back' | 'title' | 'status' | 'statusLabel' | 'badges' | 'saveState'> & {
  placed: ReturnType<typeof placePageActions>
  /** The main step, unless it stands in the bar at the bottom. */
  main: ReactNode
}

function RecordHeader(props: HeaderProps) {
  const { t } = useTranslation('common')
  const { back, placed } = props
  return (
    <PageHeader
      record
      className="mb-0 gap-2"
      leading={
        <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
          <Link to={back.to} aria-label={back.label}><ArrowLeft className="size-4" aria-hidden="true" /></Link>
        </Button>
      }
      title={props.title}
      badge={<><StatusSlot status={props.status} label={props.statusLabel} entries={placed.status} />{props.badges}</>}
      actions={
        <>
          {props.saveState}
          <LabelMenu entries={placed.documents} label={t('recordPage.documents')} icon={FileText} />
          <LabelMenu entries={placed.create} label={t('recordPage.create')} icon={Plus} />
          <DocumentMoreMenu entries={placed.more} />
          {props.main}
        </>
      }
    />
  )
}

/** The bar at the end of the window, also below a short document. */
const WITH_BAR = '-mb-4 md:-mb-6 md:min-h-[calc(100svh-6.75rem)] md:gap-3'

function sidePanels(side: RecordPageProps['side']) {
  const panels = Array.isArray(side) ? (side as readonly ReactNode[]) : [side as ReactNode]
  // Without a panel the main column takes the whole width.
  if (!panels.some(Boolean)) return undefined
  // An empty entry keeps its number, so that the cards after it keep what is typed in them.
  return panels.map((panel, index) => (panel ? <SidePanel key={index}>{panel}</SidePanel> : null))
}

/** The button that comes next with the reason why it is blocked: the caller decides where both stand. */
function useMainStep(props: RecordPageProps, action: PageAction | undefined) {
  const id = useId()
  const button = props.mainAction ?? (action ? <MainButton action={action} reasonId={id} /> : null)
  return { button, reason: { id, text: action?.reason } }
}

/**
 * The one frame of every page that shows a record: title with status, facts, one line of notices, the work in the main
 * column, everything else beside it. A page passes data and steps; places, sizes, gaps and phone layout are decided here.
 */
export function RecordPage(props: RecordPageProps) {
  const { totals, footer } = props
  const placed = placePageActions(props.actions ?? [], Boolean(props.mainAction || footer))
  const { button, reason } = useMainStep(props, placed.main)
  const hasBar = Boolean(totals || footer)
  const main = button ? <MainSlot reason={totals ? undefined : reason}>{button}</MainSlot> : null
  const facts = (props.facts ?? []).filter(isFact).map(linked)
  return (
    <DocumentPageLayout
      wideMain
      className={hasBar ? WITH_BAR : 'md:gap-3'}
      header={<RecordHeader {...props} placed={placed} main={totals ? null : main} />}
      facts={props.factsBar ?? <DocumentFactsBar facts={facts} />}
      notices={<DocumentNotices notices={props.notices ?? []} details={props.noticeDetails} />}
      aside={sidePanels(props.side)}
      asideLabel={props.sideLabel}
      footer={totals ? <DocumentTotalsBar compactOnPhone className="mt-auto" {...totals} primaryAction={main} disabledReason={reason} /> : footer}
    >
      <CardPlaceContext value="main">{props.children}</CardPlaceContext>
    </DocumentPageLayout>
  )
}
