import type { ReactElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { mapPickerlDueRow, buildPickerlDueColumns, type PickerlDueRow } from './pickerl-due-columns'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n/init-i18n'
import type { components } from '@/api/generated/openapi'

registerGermanUiForTests()

const baseVehicle = { id: 'v1', make: 'VW', model: 'Golf', plate: 'W-PK05' } as components['schemas']['VehicleResponseDto']

function rowWith(pickerl: Record<string, unknown>): PickerlDueRow {
  return mapPickerlDueRow({ ...baseVehicle, pickerl_due: pickerl } as components['schemas']['VehicleResponseDto'], '—')
}

function renderGraceCell(row: PickerlDueRow) {
  const columns = buildPickerlDueColumns({
    t: i18n.getFixedT('de', 'vehicles'),
    emDash: '—',
    canManagePickerl: false,
    onRecordContact: () => {},
    onRecordPickerl: () => {},
    onOpenOrder: () => {},
    onCreateOrder: () => {},
    onHide: () => {},
    onUnhide: () => {},
    getPlanHref: () => null,
  })
  const column = columns.find((c) => 'accessorKey' in c && c.accessorKey === 'latestValidUntil')!
  const Cell = column.cell as (ctx: { row: { original: PickerlDueRow } }) => ReactElement
  render(<Cell row={{ original: row }} />)
}

afterEach(cleanup)

describe('Pickerl date formats (AUT-1816)', () => {
  it('formats last inspection as TT.MM.JJJJ and due month as MM/JJJJ', () => {
    const row = rowWith({ status: 'DUE_SOON', due_month: '2026-08', last_inspected_on: '2018-03-05' })
    expect(row.lastInspection).toBe('05.03.2018')
    expect(row.dueMonth).toBe('08/2026')
  })

  it('formats last inspection in English as DD/MM/YYYY', () => {
    const row = mapPickerlDueRow(
      { ...baseVehicle, pickerl_due: { last_inspected_on: '2018-03-05' } } as components['schemas']['VehicleResponseDto'],
      '—',
      'en',
    )
    expect(row.lastInspection).toBe('05/03/2018')
  })

  it('shows the placeholder without data', () => {
    const row = rowWith({ status: 'UNKNOWN', due_month: null, last_inspected_on: null })
    expect(row.lastInspection).toBeNull()
    expect(row.dueMonth).toBe('—')
  })
})

describe('Pickerl grace column (AUT-1809)', () => {
  it('maps grace end and remaining days from the API', () => {
    const row = rowWith({ status: 'IN_GRACE', due_month: '2026-08', latest_valid_until: '2026-12-31', days_remaining: 25 })
    expect(row).toMatchObject({ status: 'IN_GRACE', latestValidUntil: '2026-12-31', daysRemaining: 25 })
  })

  it('shows "Spätestens bis" with the remaining days', () => {
    renderGraceCell(rowWith({ status: 'IN_GRACE', due_month: '2026-08', latest_valid_until: '2026-12-31', days_remaining: 25 }))
    expect(screen.getByTestId('pickerl-grace-end').textContent).toContain('31.12.2026')
    expect(screen.getByTestId('pickerl-grace-end').textContent).toBe('31.12.2026noch 25 Tage')
  })

  it('uses the singular for one day and a last-day text for zero', () => {
    renderGraceCell(rowWith({ status: 'IN_GRACE', due_month: '2026-08', latest_valid_until: '2026-12-31', days_remaining: 1 }))
    expect(screen.getByTestId('pickerl-grace-end').textContent).toBe('31.12.2026noch 1 Tag')
    cleanup()
    renderGraceCell(rowWith({ status: 'IN_GRACE', due_month: '2026-08', latest_valid_until: '2026-12-31', days_remaining: 0 }))
    expect(screen.getByTestId('pickerl-grace-end').textContent).toBe('31.12.2026nur noch heute')
  })

  it('shows the date without remaining days when expired, and a dash when unknown', () => {
    renderGraceCell(rowWith({ status: 'OVERDUE', due_month: '2026-07', latest_valid_until: '2026-11-30', days_remaining: null }))
    expect(screen.getByTestId('pickerl-grace-end').textContent).toBe('30.11.2026')
    cleanup()
    renderGraceCell(rowWith({ status: 'UNKNOWN', due_month: null }))
    expect(document.body.textContent).toBe('—')
  })
})

describe('Pickerl row actions (AUT-1818)', () => {
  it('words the sticker action as a verb and makes "Kontakt erfassen" the single primary button', () => {
    const recorded: string[] = []
    const columns = buildPickerlDueColumns({
      t: i18n.getFixedT('de', 'vehicles'),
      emDash: '—',
      canManagePickerl: true,
      onRecordContact: () => {},
      onRecordPickerl: (row) => recorded.push(row.plate),
      onOpenOrder: () => {},
      onCreateOrder: () => {},
      onHide: () => {},
      onUnhide: () => {},
      getPlanHref: () => null,
    })
    const column = columns.find((c) => 'id' in c && c.id === 'actions')!
    const Cell = column.cell as (ctx: { row: { original: PickerlDueRow } }) => ReactElement
    render(<Cell row={{ original: rowWith({ status: 'DUE_SOON', due_month: '2026-08' }) }} />)
    expect(screen.queryByRole('button', { name: 'Pickerl erfasst' })).toBeNull()
    screen.getByRole('button', { name: 'Neue Plakette eintragen' }).click()
    expect(recorded).toEqual(['W-PK05'])
    const contact = screen.getByRole('button', { name: 'Kontakt erfassen' })
    expect(contact.className).toContain('bg-primary')
    const primary = screen.getAllByRole('button').filter((b) => b.className.includes('bg-primary'))
    expect(primary).toHaveLength(1)
  })
})

describe('Pickerl status reason (AUT-2361)', () => {
  function renderStatusCell(row: PickerlDueRow) {
    const columns = buildPickerlDueColumns({
      t: i18n.getFixedT('de', 'vehicles'),
      emDash: '—',
      canManagePickerl: false,
      onRecordContact: () => {},
      onRecordPickerl: () => {},
      onOpenOrder: () => {},
      onCreateOrder: () => {},
      onHide: () => {},
      onUnhide: () => {},
      getPlanHref: () => null,
    })
    const column = columns.find((c) => 'accessorKey' in c && c.accessorKey === 'status')!
    const Cell = column.cell as (ctx: { row: { original: PickerlDueRow } }) => ReactElement
    render(
      <MemoryRouter>
        <Cell row={{ original: row }} />
      </MemoryRouter>,
    )
  }

  it('shows the reason and a link to the vehicle when the first registration is missing', () => {
    const row = rowWith({ status: 'UNKNOWN', due_month: null, warnings: [{ code: 'FIRST_REGISTRATION_MISSING', message: 'x' }] })
    expect(row.unknownReason).toBe('FIRST_REGISTRATION_MISSING')
    renderStatusCell(row)
    expect(screen.getByTestId('pickerl-unknown-reason').textContent).toContain('Erstzulassung fehlt')
    expect(screen.getByRole('link', { name: 'Erstzulassung nachtragen' }).getAttribute('href')).toBe('/vehicles/v1')
  })

  it('shows the no-inspection reason without a link', () => {
    renderStatusCell(rowWith({ status: 'UNKNOWN', due_month: null, warnings: [{ code: 'NO_INSPECTION_RECORDS', message: 'x' }] }))
    expect(screen.getByTestId('pickerl-unknown-reason').textContent).toContain('Keine Begutachtung erfasst')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it.each(['OVERDUE', 'OK', 'IN_GRACE'])('adds no reason for status %s', (status) => {
    renderStatusCell(rowWith({ status, due_month: '2026-07' }))
    expect(screen.queryByTestId('pickerl-unknown-reason')).toBeNull()
  })
})
