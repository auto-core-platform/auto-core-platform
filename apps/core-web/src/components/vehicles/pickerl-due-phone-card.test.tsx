import type { ReactElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toPickerlPhoneColumns } from './pickerl-due-phone-card'
import { pickerlRowContextActions } from './pickerl-row-context-actions'
import type { PickerlDueRow } from './pickerl-due-columns'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n/init-i18n'

registerGermanUiForTests()
afterEach(cleanup)

const row = {
  id: 'v1',
  plate: 'W-PK01',
  vehicle: 'VW Golf',
  customer: 'Anna Telefon',
  phone: '+43660111222',
  phoneConsentAllowed: true,
  phoneContact: 'GRANTED',
  lastContactedAt: null,
  openPickerlOrder: null,
  hidden: null,
} as unknown as PickerlDueRow

function renderCard(target: PickerlDueRow, canManagePickerl = true, onUnhide = vi.fn()) {
  const columns = toPickerlPhoneColumns([{ id: 'actions' }], {
    emDash: '—',
    canManagePickerl,
    onRecordContact: vi.fn(),
    onUnhide,
  })
  expect(columns.map((column) => column.id)).toEqual(['phoneCard'])
  const Cell = columns[0].cell as (ctx: { row: { original: PickerlDueRow } }) => ReactElement
  render(<Cell row={{ original: target }} />)
  return onUnhide
}

describe('Pickerl phone card (AUT-3660)', () => {
  it('shows customer, vehicle and a tel: link with consent', () => {
    renderCard(row)
    screen.getByText('Anna Telefon')
    screen.getByText('VW Golf')
    expect(screen.getByRole('link', { name: '+43660111222' }).getAttribute('href')).toBe('tel:+43660111222')
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Kontakt erfassen'])
  })

  it('shows the hint and no number without consent', () => {
    renderCard({ ...row, phoneConsentAllowed: false, phoneContact: 'UNKNOWN' })
    expect(screen.getByTestId('pickerl-no-consent-badge').textContent).toBe('Keine Einwilligung')
    screen.getByText('Einwilligung beim nächsten Besuch oder schriftlich einholen')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('says "Nicht anrufen" after an objection, without the consent hint (AUT-3688)', () => {
    renderCard({ ...row, phoneConsentAllowed: false, phoneContact: 'BLOCKED' })
    expect(screen.getByTestId('pickerl-card-phone').textContent).toBe('Nicht anrufen')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('marks a blocked customer and offers no tel: link (AUT-3681)', () => {
    renderCard({
      ...row,
      phoneConsentAllowed: false,
      customerHint: { block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: true },
    })
    screen.getByText('Vollsperre')
    screen.getByText('Zahlungsausfall')
    screen.getByText('Nicht kontaktieren')
    expect(screen.getByTestId('pickerl-card-phone').textContent).toBe('+43660111222')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('offers "show again" for a hidden vehicle and names the other site of an open order', () => {
    const onUnhide = renderCard({
      ...row,
      hidden: { reason: 'OTHER_WORKSHOP', note: null, hiddenAt: '', hiddenBy: null },
      openPickerlOrder: { id: 'wo', order_number: 'WO-1', site_name: 'Wien', is_active_site: false },
    } as PickerlDueRow)
    screen.getByRole('button', { name: 'Wieder einblenden' }).click()
    expect(onUnhide).toHaveBeenCalledWith('v1')
    expect(screen.getByTestId('pickerl-open-order-site').textContent).toBe('WO-1 · Wien')
  })

  it('has no button for a role without write access', () => {
    renderCard(row, false)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('Pickerl card menu (AUT-3660)', () => {
  const handlers = { onRecordPickerl: vi.fn(), onOpenOrder: vi.fn(), onCreateOrder: vi.fn() }
  const menu = (target: PickerlDueRow, phoneCard?: typeof handlers) =>
    pickerlRowContextActions({
      row: target,
      t: i18n.getFixedT('de', 'vehicles'),
      onRecordContact: vi.fn(),
      onHide: vi.fn(),
      onUnhide: vi.fn(),
      planHref: null,
      onPlan: vi.fn(),
      phoneCard,
    })

  it('adds the sticker and create-order action on phones only', () => {
    expect(menu(row).map((action) => action.label)).toEqual(['Kontakt erfassen', 'Nicht mehr erinnern'])
    const actions = menu(row, handlers)
    expect(actions.map((action) => action.label)).toEqual([
      'Kontakt erfassen',
      'Neue Plakette eintragen',
      '§57a-Auftrag anlegen',
      'Nicht mehr erinnern',
    ])
    actions[1].onClick(row)
    actions[2].onClick(row)
    expect(handlers.onRecordPickerl).toHaveBeenCalledWith(row)
    expect(handlers.onCreateOrder).toHaveBeenCalledWith('v1')
  })

  it('opens the open order instead of creating one', () => {
    const order = { id: 'wo', order_number: 'WO-1' }
    const actions = menu({ ...row, openPickerlOrder: order }, handlers)
    expect(actions[2].label).toBe('§57a-Auftrag öffnen')
    actions[2].onClick(row)
    expect(handlers.onOpenOrder).toHaveBeenCalledWith(order)
  })
})
