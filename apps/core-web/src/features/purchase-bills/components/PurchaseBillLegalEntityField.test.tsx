import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useLegalEntities } from '@/api/site-admin'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useAssignPurchaseInvoiceLegalEntity } from '@/api/usePurchaseInvoices'
import { getLegalEntityChoice, setLegalEntityChoice } from '../legal-entity-choice'
import { PurchaseBillLegalEntityAssign, PurchaseBillLegalEntityField } from './PurchaseBillLegalEntityField'

registerGermanUiForTests()

vi.mock('@/api/site-admin')
vi.mock('@/api/auth-session')
vi.mock('@/api/sites')
vi.mock('@/api/usePurchaseInvoices')

const mutate = vi.fn()

function setup(names: string[], activeEntity = 'le-2') {
  vi.mocked(useLegalEntities).mockReturnValue({
    data: names.map((name, index) => ({ id: `le-${index + 1}`, name, is_active: true })),
  } as unknown as ReturnType<typeof useLegalEntities>)
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as unknown as ReturnType<typeof useAuthSession>)
  vi.mocked(useMySites).mockReturnValue({
    data: [{ id: 'site-1', legalEntityId: activeEntity }],
  } as unknown as ReturnType<typeof useMySites>)
  vi.mocked(useAssignPurchaseInvoiceLegalEntity).mockReturnValue({ mutate, isPending: false } as unknown as ReturnType<
    typeof useAssignPurchaseInvoiceLegalEntity
  >)
}

describe('legal entity of a purchase bill (AUT-2882)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setLegalEntityChoice('')
  })

  it.each([[['Autohaus GmbH']], [[]]])('is hidden with fewer than two legal entities (%j)', (names) => {
    setup(names)
    const { container } = render(<PurchaseBillLegalEntityField />)
    expect(container).toBeEmptyDOMElement()
  })

  it("presets the active site's entity and passes an explicit choice on", async () => {
    setup(['Autohaus GmbH', 'Service GmbH'])
    render(<PurchaseBillLegalEntityField />)

    const select = screen.getByRole('combobox', { name: 'Rechtsträger' })
    expect(getLegalEntityChoice()).toBe('le-2')
    expect(select).toHaveTextContent('Service GmbH')
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Autohaus GmbH' }))
    expect(getLegalEntityChoice()).toBe('le-1')
  })

  it('asks for a choice when there is no active site entity', () => {
    setup(['Autohaus GmbH', 'Service GmbH'], '')
    render(<PurchaseBillLegalEntityField />)
    expect(screen.getByRole('combobox', { name: 'Rechtsträger' })).toHaveTextContent('Rechtsträger wählen')
    expect(getLegalEntityChoice()).toBe('')
  })

  it('assigns the entity of a saved bill at once', async () => {
    setup(['Autohaus GmbH', 'Service GmbH'])
    render(<PurchaseBillLegalEntityAssign invoiceId="bill-1" legalEntityId={null} />)

    const select = screen.getByRole('combobox', { name: 'Rechtsträger' })
    expect(select).toHaveTextContent('Rechtsträger wählen')
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Service GmbH' }))
    expect(mutate).toHaveBeenCalledWith({ id: 'bill-1', legalEntityId: 'le-2' }, expect.any(Object))
  })
})
