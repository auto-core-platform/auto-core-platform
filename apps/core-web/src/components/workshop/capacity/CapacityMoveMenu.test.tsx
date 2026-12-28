import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/lib/i18n'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { CapacityMoveMenu } from './CapacityMoveMenu'

function openMenu(onMove: () => void) {
  render(
    <CapacityMoveMenu
      orderId="order-1"
      orderNumber="WO-1"
      date="2026-10-13"
      timezone="Europe/Vienna"
      options={{ bays: [{ bayId: 'b2', name: 'Bühne 2', laterStartIso: '2026-10-13T14:00:00.000Z' }], days: [] }}
      onMove={onMove}
    />,
  )
  fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
}

describe('CapacityMoveMenu later start (AUT-3845)', () => {
  beforeAll(() => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
  })

  afterEach(async () => {
    await i18n.changeLanguage('de')
  })

  it.each([
    ['de', 'Bühne 2 · erst ab 16:00 Uhr'],
    ['en', 'Bühne 2 · from 16:00'],
  ])('WHEN a target is free only later THEN the %s item says from when and picking it sends that start', async (lng, label) => {
    await i18n.changeLanguage(lng)
    const onMove = vi.fn()
    openMenu(onMove)

    fireEvent.click(await screen.findByRole('menuitem', { name: label }))

    expect(onMove).toHaveBeenCalledWith({
      orderId: 'order-1',
      bayId: 'b2',
      targetDate: undefined,
      startIso: '2026-10-13T14:00:00.000Z',
    })
  })
})
