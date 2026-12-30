import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { EstimateSendBlockerNote, type SendBlockers } from './EstimateSendBlockerNote'

const blocker = (id: string, description: string, code: 'ZERO_UNIT_PRICE' | 'CLAIMED_FITMENT' = 'ZERO_UNIT_PRICE') => ({
  code,
  source_line_id: id,
  item_no: id,
  description,
})

const TASKS = [
  { id: 'task-1', lineItems: [{ id: 'l1' }] },
  { id: 'task-2', lineItems: [{ id: 'l2' }] },
] as unknown as NonNullable<SendBlockers['tasks']>

function Address() {
  return <output>{useLocation().search}</output>
}

function note(blockers: SendBlockers['blockers'], tasks?: SendBlockers['tasks']) {
  return render(
    <MemoryRouter initialEntries={['/workshop/orders/o1?q=a']}>
      <EstimateSendBlockerNote blockers={blockers} tasks={tasks} testId='note' />
      <Address />
    </MemoryRouter>,
  )
}

const TWO = [blocker('l1', 'Bremsentest'), blocker('l2', 'Bremsbelag', 'CLAIMED_FITMENT')]

describe('EstimateSendBlockerNote (AUT-4774)', () => {
  afterEach(async () => {
    cleanup()
    await i18n.changeLanguage('de')
  })

  it('shows nothing without blockers', () => {
    note([], TASKS)
    expect(screen.queryByTestId('note')).toBeNull()
  })

  it('names each line with its reason in German', () => {
    note(TWO, TASKS)
    expect(screen.getByRole('link', { name: 'Preis fehlt: Bremsentest' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Passung prüfen: Bremsbelag' })).toBeInTheDocument()
  })

  it('names each line with its reason in English', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    note(TWO, TASKS)
    expect(screen.getByTestId('note')).toHaveTextContent('Not ready to send')
    expect(screen.getByRole('link', { name: 'Price missing: Bremsentest' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Check fitment: Bremsbelag' })).toBeInTheDocument()
  })

  it('jumps to the price field for a missing price and to the line for a fitment note', () => {
    note(TWO, TASKS)
    expect(screen.getByRole('link', { name: 'Preis fehlt: Bremsentest' })).toHaveAttribute(
      'href',
      '/workshop/orders/o1?q=a&task=task-1&line=l1&field=price',
    )
    fireEvent.click(screen.getByRole('link', { name: 'Passung prüfen: Bremsbelag' }))
    expect(screen.getByRole('status')).toHaveTextContent('?q=a&task=task-2&line=l2')
    expect(screen.getByRole('status')).not.toHaveTextContent('field')
  })

  it('shows three lines and the rest behind "n weitere"', () => {
    note(['a', 'b', 'c', 'd', 'e'].map((id) => blocker(id, `Zeile ${id}`)))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: '2 weitere' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('only names the lines without the order tasks', () => {
    note(TWO)
    expect(screen.getByTestId('note')).toHaveTextContent('Preis fehlt: Bremsentest')
    expect(screen.queryByRole('link')).toBeNull()
  })
})
