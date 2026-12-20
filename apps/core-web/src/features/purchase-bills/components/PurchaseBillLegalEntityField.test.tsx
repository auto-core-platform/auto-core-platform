import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useLegalEntities } from '@/api/site-admin'
import { getLegalEntityChoice, setLegalEntityChoice } from '../legal-entity-choice'
import { PurchaseBillLegalEntityField } from './PurchaseBillLegalEntityField'

registerGermanUiForTests()

vi.mock('@/api/site-admin')
const useEntities = vi.mocked(useLegalEntities)

function entities(...names: string[]) {
  useEntities.mockReturnValue({
    data: names.map((name, index) => ({ id: `le-${index + 1}`, name, is_active: true })),
  } as unknown as ReturnType<typeof useLegalEntities>)
}

describe('PurchaseBillLegalEntityField (AUT-2882)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setLegalEntityChoice('')
  })

  it('is hidden with a single legal entity', () => {
    entities('Autohaus GmbH')
    const { container } = render(<PurchaseBillLegalEntityField />)
    expect(container).toBeEmptyDOMElement()
  })

  it('is hidden while no legal entity is loaded', () => {
    useEntities.mockReturnValue({ data: undefined } as ReturnType<typeof useLegalEntities>)
    const { container } = render(<PurchaseBillLegalEntityField />)
    expect(container).toBeEmptyDOMElement()
  })

  it('defaults to the active site and passes an explicit choice on', async () => {
    entities('Autohaus GmbH', 'Service GmbH')
    render(<PurchaseBillLegalEntityField />)

    const select = screen.getByRole('combobox', { name: 'Rechtsträger' })
    expect(select).toHaveTextContent('Aktiver Standort')
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Service GmbH' }))
    expect(getLegalEntityChoice()).toBe('le-2')
  })
})
