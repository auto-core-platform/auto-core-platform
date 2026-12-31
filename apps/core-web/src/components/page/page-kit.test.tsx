import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyValue } from '@/components/ui/empty-value'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { FactList } from './FactList'
import type { PageTotals } from './live-totals'
import { PageCard } from './PageCard'
import { placePageActions, type PageAction } from './page-actions'
import { RecordPage, type RecordPageProps } from './RecordPage'
import { RecordState } from './RecordState'
import { RecordTable, type RecordColumn } from './RecordTable'
import { RecordTabs } from './RecordTabs'

vi.mock('react-i18next', async (original) => ({ ...(await original<typeof import('react-i18next')>()), useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const step = (id: string, place: PageAction['place'], more: Partial<PageAction> = {}): PageAction => ({ id: `test.${id}`, label: id, icon: undefined, disabled: false, danger: false, run: vi.fn(), place, ...more })
const back = { to: '/list', label: 'Zurück' }

function Where() {
  const { pathname, search } = useLocation()
  return <output>{pathname + search}</output>
}
const show = (ui: React.ReactNode, at = '/record') => render(<MemoryRouter initialEntries={[at]}><Routes><Route path="*" element={<>{ui}<Where /></>} /></Routes></MemoryRouter>)

describe('placePageActions', () => {
  it('offers one main step, moves a second one to "more", and puts red steps last', () => {
    const placed = placePageActions([step('delete', 'more', { danger: true }), step('send', 'main'), step('pay', 'main'), step('copy', 'more')])
    expect(placed.main?.label).toBe('send')
    expect(placed.more.map((entry) => entry.label)).toEqual(['pay', 'copy', 'delete'])
  })

  it('loses no main step beside an own main button', () => {
    const placed = placePageActions([step('send', 'main')], { hasOwnMain: true })
    expect(placed.main).toBeUndefined()
    expect(placed.more.map((entry) => entry.label)).toEqual(['send'])
  })

  it.each([
    ['there is room THEN the first step beside it gets the place and the second goes to "⋯"', true, [step('copy', 'beside'), step('pay', 'beside')], 'copy', ['pay']],
    ['there is no room THEN every step beside it goes to "⋯", red ones last', false, [step('drop', 'beside', { danger: true }), step('copy', 'beside'), step('print', 'more')], undefined, ['copy', 'print', 'drop']],
    ['there is no room but the step has another place THEN it is not repeated', false, [step('advance', 'beside'), step('advance', 'status')], undefined, []],
  ] as const)('WHEN %s', (_name, hasBeside, actions, beside, more) => {
    const placed = placePageActions(actions, { hasBeside })
    expect(placed.beside?.label).toBe(beside)
    expect(placed.more.map((entry) => entry.label)).toEqual(more)
  })
})

describe('RecordPage', () => {
  it('AUT-4781: on a phone one menu holds every step but the main one, "Neu" and "Belege" under their names', async () => {
    vi.stubGlobal('innerWidth', 390)
    const print = vi.fn()
    show(
      <RecordPage back={back} title="R-1" status="Offen" documentsExtra={<p>QR</p>}
        actions={[step('send', 'main'), step('copy', 'more'), step('credit', 'new'), step('print', 'documents', { run: print }), step('delete', 'more', { danger: true })]}>x</RecordPage>,
    )
    const header = screen.getByTestId('record-page-header')
    expect(within(header).getByRole('link', { name: 'Zurück' })).toHaveAttribute('href', '/list')
    expect(within(header).getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual(['peek.moreActions', 'send'])
    fireEvent.keyDown(within(header).getByRole('button', { name: 'peek.moreActions' }), { key: 'ArrowDown' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['copy', 'delete', 'credit', 'print'])
    expect(within(within(menu).getByRole('group', { name: 'recordPage.create' })).getByRole('menuitem')).toHaveTextContent('credit')
    expect(menu).toHaveTextContent('QR')
    fireEvent.click(within(within(menu).getByRole('group', { name: 'recordPage.documents' })).getByRole('menuitem'))
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
  })

  const amount = (id: string) => ({ id, label: id, text: '€ 1,00' })
  const totals: PageTotals = { net: amount('Netto'), vat: [], gross: amount('Summe') }
  type Blocked = Pick<PageAction, 'disabled' | 'pending' | 'reason'>
  /** The main step at each of its places, with the same behaviour everywhere. */
  const MAIN_PLACES: [string, (state: Partial<Blocked>, run?: () => void) => Partial<RecordPageProps>][] = [
    ['in the title line', (state, run = vi.fn()) => ({ actions: [step('send', 'main', { run, ...state })] })],
    ['in the bar', (state, run = vi.fn()) => ({ totals, actions: [step('send', 'main', { run, ...state })] })],
    ['as an own button in the bar', ({ disabled, ...state }, run) => ({
      totals,
      mainAction: { ...state, button: (reasonId) => <button type="button" data-action-id="send" disabled={disabled} aria-describedby={reasonId} onClick={run}>send</button> },
    })],
  ]

  const SAVES: { answer: string; save: () => Promise<boolean>; runs: number }[] = [
    { answer: 'works', save: async () => true, runs: 1 },
    { answer: 'is refused', save: async () => false, runs: 0 },
    { answer: 'fails', save: () => Promise.reject(new Error('offline')), runs: 0 },
  ]

  it.each(MAIN_PLACES.flatMap(([name, props]) => SAVES.map((save) => ({ name, props, ...save }))))('WHEN Ctrl+Enter meets a waiting main step $name THEN it saves first and, when that $answer, runs $runs times', async ({ props, save: answer, runs }) => {
    const run = vi.fn()
    const save = vi.fn(answer)
    const page = (pending: boolean) => (
      <MemoryRouter><RecordPage back={back} title="R-1" unsaved={() => save} {...props({ pending, disabled: pending }, run)}>x</RecordPage></MemoryRouter>
    )
    const { rerender } = render(page(true))
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(save).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
    await act(async () => {})
    rerender(page(false))
    expect(run).toHaveBeenCalledTimes(runs)
  })

  it.each(MAIN_PLACES)('WHEN Ctrl+Enter is pressed THEN the main step %s runs once', (_name, props) => {
    const run = vi.fn()
    show(<RecordPage back={back} title="R-1" {...props({}, run)}>x</RecordPage>)
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it.each(MAIN_PLACES)('WHEN the main step %s is blocked THEN its reason stands below it and describes it', (_name, props) => {
    show(<RecordPage back={back} title="R-1" {...props({ disabled: true, reason: 'Adresse fehlt' })}>x</RecordPage>)
    const button = screen.getByRole('button', { name: 'send' })
    const reason = screen.getByText('Adresse fehlt')
    expect(button).toBeDisabled()
    expect(reason.id).not.toBe('')
    expect(button).toHaveAttribute('aria-describedby', reason.id)
    expect(button.compareDocumentPosition(reason)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it.each(MAIN_PLACES)('WHEN the main step %s can run THEN nothing describes it', (_name, props) => {
    show(<RecordPage back={back} title="R-1" {...props({})}>x</RecordPage>)
    expect(screen.getByRole('button', { name: 'send' })).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  const bar = () => within(screen.getByTestId('document-totals'))
  const blockedCopy = step('copy', 'beside', { disabled: true, reason: 'Teile fehlen', note: 'Teile fehlen' })

  it('WHEN there is room THEN a step beside the main one is a quiet button left of it, and Ctrl+Enter runs only the main one', () => {
    const copy = vi.fn()
    const send = vi.fn()
    show(<RecordPage back={back} title="R-1" totals={totals} actions={[step('send', 'main', { run: send }), step('copy', 'beside', { run: copy })]}>x</RecordPage>)
    expect(bar().getAllByRole('button').map((button) => button.textContent)).toEqual(['copy', 'send'])
    expect(bar().getByRole('button', { name: 'copy' })).not.toHaveClass('bg-primary')
    expect(bar().getByRole('button', { name: 'send' })).toHaveClass('bg-primary')
    expect(screen.queryByRole('button', { name: 'peek.moreActions' })).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(copy).not.toHaveBeenCalled()
    fireEvent.click(bar().getByRole('button', { name: 'copy' }))
    expect(copy).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['on a phone', 390, totals],
    ['without a bar', 1440, undefined],
  ])('WHEN there is no room for a step beside the main one (%s) THEN it stands in "⋯" with its reason', async (_name, width, amounts) => {
    vi.stubGlobal('innerWidth', width)
    show(<RecordPage back={back} title="R-1" totals={amounts} actions={[step('send', 'main'), blockedCopy]}>x</RecordPage>)
    expect(screen.queryByRole('button', { name: 'copy' })).toBeNull()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: 'peek.moreActions' }), { key: 'Enter' })
    const entry = await screen.findByRole('menuitem', { name: /copy/ })
    expect(entry).toHaveAttribute('aria-disabled', 'true')
    expect(entry).toHaveTextContent('Teile fehlen')
  })

  it('WHEN only the step beside the main one is blocked THEN the bar shows its reason and links it with that button', () => {
    show(<RecordPage back={back} title="R-1" totals={totals} actions={[step('send', 'main'), blockedCopy]}>x</RecordPage>)
    expect(bar().getByRole('button', { name: 'copy' })).toBeDisabled()
    expect(bar().getByRole('button', { name: 'copy' })).toHaveAttribute('aria-describedby', bar().getByText('Teile fehlen').id)
  })

  it.each(MAIN_PLACES.slice(1))('WHEN only the step beside the main one is blocked THEN the main step %s is not described by that reason', (_name, props) => {
    const { actions = [], ...rest } = props({})
    show(<RecordPage back={back} title="R-1" {...rest} actions={[...actions, blockedCopy]}>x</RecordPage>)
    expect(bar().getByRole('button', { name: 'send' })).toBeEnabled()
    expect(bar().getByRole('button', { name: 'send' })).not.toHaveAccessibleDescription()
  })

  it('WHEN both steps of the bar are blocked THEN the reason of the main one shows, and it does not describe the other', () => {
    show(<RecordPage back={back} title="R-1" totals={totals} actions={[step('send', 'main', { disabled: true, reason: 'Adresse fehlt' }), blockedCopy]}>x</RecordPage>)
    expect(bar().getByRole('button', { name: 'send' })).toHaveAccessibleDescription('Adresse fehlt')
    expect(bar().getByRole('button', { name: 'copy' })).not.toHaveAccessibleDescription('Adresse fehlt')
  })

  it.each([
    ['no step at all', {}, [], null],
    ['only a step beside it', { actions: [step('copy', 'beside')] }, ['copy'], null],
    ['only a reason', { mainAction: { button: () => null, reason: 'Teile sind bestellt' } }, [], 'Teile sind bestellt'],
  ] as [string, Partial<RecordPageProps>, string[], string | null][])('WHEN the bar has %s THEN it still shows the amounts, and Ctrl+Enter does nothing', (_name, props, buttons, reason) => {
    show(<RecordPage back={back} title="R-1" totals={totals} {...props}>x</RecordPage>)
    expect(bar().getAllByRole('term').map((term) => term.textContent)).toEqual(['Netto', 'Summe'])
    expect(bar().queryAllByRole('button').map((button) => button.textContent)).toEqual(buttons)
    expect(screen.queryByTestId('page-main-action')).toBeNull()
    expect(bar().queryByTestId('disabled-reason')?.textContent ?? null).toBe(reason)
    // Not taken over by the page: the key keeps its own meaning.
    expect(fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })).toBe(true)
  })

  it('follows a main step that is a link once the unsaved input is saved', async () => {
    const page = (pending: boolean) => <RecordPage back={back} title="R-1" unsaved={() => async () => true} actions={[step('open', 'main', { href: '/next', pending, disabled: pending })]}>x</RecordPage>
    const wrap = (pending: boolean) => <MemoryRouter initialEntries={['/record']}>{page(pending)}<Where /></MemoryRouter>
    const { rerender } = render(wrap(true))
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true })
    await act(async () => {})
    expect(screen.getByRole('status')).toHaveTextContent('/record')
    rerender(wrap(false))
    expect(screen.getByRole('status')).toHaveTextContent('/next')
  })

  it('renders a step that opens another page as a link, as main button and in a menu', async () => {
    show(<RecordPage back={back} title="R-1" actions={[step('open', 'main', { href: '/a' }), step('order', 'new', { href: '/b' })]}>x</RecordPage>)
    expect(screen.getByRole('link', { name: 'open' })).toHaveAttribute('href', '/a')
    fireEvent.keyDown(screen.getByRole('button', { name: 'recordPage.create' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'order' }))
    expect(screen.getByRole('status')).toHaveTextContent('/b')
  })

  const documents = () => screen.queryByRole('button', { name: 'recordPage.documents' })

  it('shows a single document as a button with its own name, several in the menu', () => {
    const run = vi.fn()
    const { unmount } = show(<RecordPage back={back} title="R-1" actions={[step('pdf', 'documents', { run })]}>x</RecordPage>)
    expect(documents()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'pdf' }))
    expect(run).toHaveBeenCalledTimes(1)
    unmount()
    show(<RecordPage back={back} title="R-1" actions={[step('pdf', 'documents'), step('print', 'documents')]}>x</RecordPage>)
    expect(documents()).toBeInTheDocument()
  })

  it('shows extra content below the documents, also without a document', () => {
    show(<RecordPage back={back} title="R-1" documentsExtra={<p>Code</p>}>x</RecordPage>)
    fireEvent.keyDown(documents()!, { key: 'Enter' })
    expect(screen.getByRole('menu')).toHaveTextContent('Code')
  })

  it('says below the buttons why a step is blocked that asks for it', () => {
    show(<RecordPage back={back} title="R-1" actions={[step('send', 'more', { disabled: true, reason: 'Adresse fehlt', reasonOnPage: true })]}>x</RecordPage>)
    expect(screen.getByText('Adresse fehlt')).toBeInTheDocument()
  })

  it('names the step of each reason when several stand below the buttons', () => {
    const blocked = (id: string, reason: string) => step(id, 'more', { disabled: true, reason, reasonOnPage: true })
    show(<RecordPage back={back} title="R-1" actions={[blocked('send', 'Adresse fehlt'), blocked('bill', 'Preis fehlt')]}>x</RecordPage>)
    expect(screen.getByText('send: Adresse fehlt')).toHaveAttribute('id', 'test.send-reason')
    expect(screen.getByText('bill: Preis fehlt')).toHaveAttribute('id', 'test.bill-reason')
  })

  it('leaves out empty facts and shows no empty side panel', () => {
    show(<RecordPage back={back} title="R-1" facts={[{ id: 'a', label: 'Kunde', value: 'Muster', to: '/customers/1', testId: 'customer' }, null, false]}>x</RecordPage>)
    expect(screen.getByTestId('customer')).toHaveAttribute('href', '/customers/1')
    expect(screen.queryByTestId('document-side-panel')).toBeNull()
  })

  it('gives a card its frame in the main column and none in the side panel', () => {
    show(<RecordPage back={back} title="R-1" sideLabel="Daneben" side={<PageCard title="Seite" testId="side" />}><PageCard title="Haupt" testId="main" /></RecordPage>)
    expect(screen.getByTestId('side')).toHaveClass('border-0')
    expect(screen.getByTestId('main')).not.toHaveClass('border-0')
  })

  it('puts the main step into the totals bar, once', () => {
    show(<RecordPage back={back} title="R-1" totals={totals} actions={[step('send', 'main')]}>x</RecordPage>)
    expect(screen.getAllByRole('button', { name: 'send' })).toEqual([bar().getByRole('button', { name: 'send' })])
  })

  it('keeps a main step in "⋯" beside an own main button', async () => {
    show(<RecordPage back={back} title="R-1" actions={[step('send', 'main')]} totals="live" mainAction={{ button: () => <button type="button">own</button> }}>x</RecordPage>)
    fireEvent.keyDown(screen.getByRole('button', { name: 'peek.moreActions' }), { key: 'Enter' })
    expect(await screen.findByRole('menuitem', { name: 'send' })).toBeInTheDocument()
  })

  it.each([[[]], [[null, false]]])('reserves no side column for %j', (side) => {
    show(<RecordPage back={back} title="R-1" side={side}>x</RecordPage>)
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('gives a card in a dialog its frame back, also when the side panel opened it', () => {
    show(<RecordPage back={back} title="R-1" side={<Dialog open><DialogContent><DialogTitle>Frage</DialogTitle><PageCard title="Drin" testId="inner" /></DialogContent></Dialog>}>x</RecordPage>)
    expect(screen.getByTestId('inner')).not.toHaveClass('border-0')
  })

  it('keeps the title of an empty card in the main column; in the side panel it stays only with an action', () => {
    const card = <PageCard title="Wareneingänge" empty>Zeilen</PageCard>
    const { unmount } = show(<RecordPage back={back} title="R-1">{card}</RecordPage>)
    expect(screen.getByText('Wareneingänge')).toBeInTheDocument()
    expect(screen.queryByText('Zeilen')).toBeNull()
    unmount()
    show(<RecordPage back={back} title="R-1" side={<>{card}<PageCard title="Notizen" empty action={<button type="button">Neu</button>} /></>}>x</RecordPage>)
    expect(screen.queryByRole('heading', { name: 'Wareneingänge' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Notizen' })).toBeInTheDocument()
  })

  it('shows the button of every notice, the others once they are opened', () => {
    const notice = (id: string) => ({ id, content: id, action: <button type="button">{`Schritt ${id}`}</button> })
    show(<RecordPage back={back} title="R-1" notices={[notice('a'), notice('b')]}>x</RecordPage>)
    expect(screen.getByRole('button', { name: 'Schritt a' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Schritt b' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'documentNotices.more' }))
    expect(screen.getByRole('button', { name: 'Schritt b' })).toBeInTheDocument()
  })
})

it('a list gives every side card its own panel', () => {
  show(<RecordPage back={back} title="R-1" side={[<PageCard key="a" title="Eins" />, null, <PageCard key="b" title="Zwei" />]}>x</RecordPage>)
  const panels = screen.getAllByTestId('document-side-panel')
  expect(panels).toHaveLength(2)
  const [first, last] = panels
  expect(first).toHaveTextContent('Eins')
  expect(last).toHaveTextContent('Zwei')
})

describe('RecordTable', () => {
  type Row = { id: string; name: string }
  const columns: RecordColumn<Row>[] = [
    { id: 'name', header: 'Name', phone: 'title', cell: (row) => row.name },
    { id: 'plate', header: 'Kennzeichen', cell: () => <EmptyValue /> },
  ]
  const table = (rows: Row[]) => <RecordTable label="Fahrzeuge" columns={columns} groups={[{ id: 'all', rows }]} rowId={(row) => row.id} rowHref={(row) => `/cars/${row.id}`} empty="Keine" />

  it('opens a row by its link and by a click beside it', () => {
    show(table([{ id: '1', name: 'Kombi' }]))
    expect(screen.getByRole('link', { name: 'Kombi' })).toHaveAttribute('href', '/cars/1')
    fireEvent.click(screen.getAllByRole('cell')[1]!)
    expect(screen.getByRole('status')).toHaveTextContent('/cars/1')
  })

  it('has a link in the first cell without a title column, and shows the sum of a group without a title', () => {
    show(<RecordTable label="Teile" columns={[{ id: 'a', header: 'A', cell: (row: Row) => row.name }]} groups={[{ id: 'g', rows: [{ id: '1', name: 'Filter' }], total: { label: 'Summe', value: '€ 5,00' } }]} rowId={(row) => row.id} rowHref={() => '/a'} empty="Keine" />)
    expect(screen.getByRole('link', { name: 'Filter' })).toBeInTheDocument()
    expect(screen.getByText('€ 5,00')).toBeInTheDocument()
  })

  it('says so when there is nothing', () => {
    show(table([]))
    expect(screen.getByText('Keine')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('RecordTabs', () => {
  const tabs = [{ id: 'a', label: 'Verlauf', content: 'eins' }, false as const, { id: 'b', label: 'Fahrzeuge', count: 2, content: 'zwei' }]

  it('keeps the open tab in the address and the default out of it', () => {
    show(<RecordTabs label="Kunde" tabs={tabs} />, '/record?tab=unknown&x=1')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('eins')
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Fahrzeuge/ }), { button: 0 })
    expect(screen.getByRole('status')).toHaveTextContent('/record?tab=b&x=1')
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Verlauf' }), { button: 0 })
    expect(screen.getByRole('status')).toHaveTextContent('/record?x=1')
  })
})

it('RecordTabs never scrolls the page on opening', () => {
  const original = Element.prototype.scrollIntoView
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  show(<RecordTabs label="Kunde" tabs={[{ id: 'a', label: 'Verlauf', content: 'eins' }]} />)
  Element.prototype.scrollIntoView = original
  expect(scroll).not.toHaveBeenCalled()
})

describe('RecordState', () => {
  const state = (query: Partial<Parameters<typeof RecordState<string>>[0]['query']>) => (
    <RecordState query={{ data: undefined, isPending: false, error: null, refetch: vi.fn(), ...query }} back={back} notFound="Nicht gefunden">{(record) => record}</RecordState>
  )

  it('offers a second try after a failure, but not for a missing record', () => {
    const refetch = vi.fn()
    const { unmount } = show(state({ error: new Error('x'), refetch }))
    fireEvent.click(screen.getByRole('button', { name: 'recordPage.retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    unmount()
    const silent = show(<RecordState query={{ data: undefined, isPending: false, error: {}, refetch }} back={back} notFound="Nicht gefunden" failed="Laden fehlgeschlagen">{() => null}</RecordState>)
    expect(screen.getByText('Laden fehlgeschlagen')).toBeInTheDocument()
    silent.unmount()
    show(state({}))
    expect(screen.getByText('Nicht gefunden')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('link', { name: 'Zurück' })).toHaveAttribute('href', '/list')
  })
})

it('FactList leaves out what is missing', () => {
  render(<FactList items={[{ id: 'a', label: 'Zahlungsziel', value: '14 Tage' }, null]} />)
  expect(within(screen.getByRole('definition')).getByText('14 Tage')).toBeInTheDocument()
  expect(screen.getAllByRole('term')).toHaveLength(1)
})
