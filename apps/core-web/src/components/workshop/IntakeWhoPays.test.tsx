import { cleanup, fireEvent, render, renderHook, act, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useIntakeWhoPays } from '@/features/workshop/use-intake-who-pays'
import { registerGermanUiForTests } from '@/test/german-ui'
import deEnums from '../../../../../locales/de/enums.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { IntakeWhoPays } from './IntakeWhoPays'

const state = vi.hoisted(() => ({
  split: true,
  status: undefined as 'OK' | 'MISSING' | 'AMBIGUOUS' | undefined,
  permissions: new Set<string>(),
  availabilityArgs: [] as Array<[string | null, string | undefined]>,
}))

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: (_entity: undefined, options: { enabled: boolean }) => ({
    data: options.enabled ? { split_invoicing_enabled: state.split } : undefined,
  }),
}))
vi.mock('@/api/payer-availability', () => ({
  usePayerAvailability: (bearer: string | null, vehicleId: string | undefined) => {
    state.availabilityArgs.push([bearer, vehicleId])
    return { data: bearer && state.status ? { status: state.status } : undefined }
  },
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ permissions: state.permissions }) }))
vi.mock('@/components/customers/BillToCustomerPicker', () => ({
  BillToCustomerPicker: (props: {
    value: { name: string } | null
    onChange: (next: { id: string; name: string } | null) => void
  }) => (
    <button type="button" onClick={() => props.onChange({ id: 'insurer', name: 'Versicherer AG' })}>
      {props.value?.name ?? 'pick'}
    </button>
  ),
}))

registerGermanUiForTests()

const texts = deWorkshop.whoPays

const NEW_ORDER = { takesOver: false, order: null }
const takeover = (default_cost_bearer: string) => ({ takesOver: true, order: { id: 'wo-planned', default_cost_bearer } as never })

function Harness({ hidden = false, decision = NEW_ORDER }: { hidden?: boolean; decision?: Parameters<typeof useIntakeWhoPays>[1]['decision'] }) {
  const whoPays = useIntakeWhoPays('veh-1', { open: true, hidden, decision })
  return (
    <MemoryRouter>
      <IntakeWhoPays state={whoPays} customerId="cust-1" />
      <output data-testid="payload">{JSON.stringify(whoPays.payload)}</output>
      <output data-testid="changed">{String(whoPays.changed)}</output>
    </MemoryRouter>
  )
}

const radio = (name: string) => screen.getByRole('radio', { name })
const payload = () => screen.getByTestId('payload').textContent

beforeEach(() => {
  state.split = true
  state.status = undefined
  state.permissions = new Set(['finance.settings.read', 'finance.settings.update'])
  state.availabilityArgs = []
})
afterEach(cleanup)

describe('IntakeWhoPays (AUT-3911)', () => {
  it('WHEN split invoicing is on THEN "Wer zahlt?" offers four payers with Kunde preselected and sends nothing', () => {
    render(<Harness />)
    expect(screen.getAllByRole('radio')).toHaveLength(4)
    expect(radio(deEnums.costBearer.CUSTOMER)).toBeChecked()
    expect(payload()).toBe('{}')
  })

  it('WHEN split invoicing is off THEN there is no payer question and only the recipient stays', () => {
    state.split = false
    render(<Harness />)
    expect(screen.queryByTestId('intake-who-pays')).toBeNull()
    expect(screen.getByTestId('intake-invoice-recipient')).toBeInTheDocument()
  })

  it('WHEN the dialog is a §57a intake THEN nothing is shown', () => {
    render(<Harness hidden />)
    expect(screen.queryByTestId('intake-invoice-recipient')).toBeNull()
  })

  it('WHEN Garantie is chosen THEN it is sent for the new tasks and there is no insurer cost bearer', () => {
    render(<Harness />)
    fireEvent.click(radio(deEnums.costBearer.WARRANTY))
    expect(payload()).toBe('{"defaultCostBearer":"WARRANTY"}')
    expect(state.availabilityArgs.at(-1)).toEqual(['WARRANTY', 'veh-1'])
    expect(screen.queryByRole('radio', { name: /Versicherung/ })).toBeNull()
  })

  it('WHEN no payer is on file THEN the selection says so at once, with the way to the settings', () => {
    state.status = 'MISSING'
    render(<Harness />)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(radio(deEnums.costBearer.GOODWILL))
    expect(screen.getByRole('alert')).toHaveTextContent(texts.missing)
    expect(screen.getByRole('link', { name: texts.settingsLink })).toHaveAttribute('href', '/settings/finance')
  })

  it('WHEN the member may not edit settings THEN the hint names who does instead of a link', () => {
    state.status = 'MISSING'
    state.permissions = new Set(['finance.settings.read'])
    render(<Harness />)
    fireEvent.click(radio(deEnums.costBearer.WARRANTY))
    expect(screen.getByRole('alert')).toHaveTextContent(texts.askAdmin)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('WHEN several payers fit THEN the hint says to choose on the task', () => {
    state.status = 'AMBIGUOUS'
    render(<Harness />)
    fireEvent.click(radio(deEnums.costBearer.WARRANTY))
    expect(screen.getByRole('alert')).toHaveTextContent(texts.ambiguous)
  })

  it('WHEN an insurer is picked as invoice recipient THEN it is sent as bill-to', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'pick' }))
    expect(payload()).toBe('{"billToCustomerId":"insurer"}')
  })

  it('WHEN the role may not read the finance settings THEN they are not read and no choice shows', () => {
    state.permissions = new Set()
    render(<Harness />)
    expect(screen.queryByTestId('intake-who-pays')).toBeNull()
  })

  it('WHEN a planned order with Garantie is taken over THEN Garantie is preselected and Kunde can replace it', () => {
    render(<Harness decision={takeover('WARRANTY')} />)
    expect(radio(deEnums.costBearer.WARRANTY)).toBeChecked()
    expect(payload()).toBe('{"defaultCostBearer":"WARRANTY"}')
    fireEvent.click(radio(deEnums.costBearer.CUSTOMER))
    expect(radio(deEnums.costBearer.CUSTOMER)).toBeChecked()
    expect(payload()).toBe('{"defaultCostBearer":"CUSTOMER"}')
  })

  it('WHEN the choice switches between a new order and a takeover THEN a pick does not carry over', () => {
    const view = render(<Harness />)
    fireEvent.click(radio(deEnums.costBearer.INTERNAL))
    view.rerender(<Harness decision={takeover('GOODWILL')} />)
    expect(radio(deEnums.costBearer.GOODWILL)).toBeChecked()
  })

  it('WHEN another payer is picked THEN closing has something to lose, and not after picking the shown one again', () => {
    render(<Harness decision={takeover('WARRANTY')} />)
    const changed = () => screen.getByTestId('changed').textContent
    expect(changed()).toBe('false')
    fireEvent.click(radio(deEnums.costBearer.CUSTOMER))
    expect(changed()).toBe('true')
    fireEvent.click(radio(deEnums.costBearer.WARRANTY))
    expect(changed()).toBe('false')
  })

  it('WHEN the dialog is reset THEN Kunde is preselected again', () => {
    const { result } = renderHook(() => useIntakeWhoPays(undefined, { open: true, hidden: false, decision: NEW_ORDER }))
    act(() => result.current.select('INTERNAL'))
    act(() => result.current.reset())
    expect(result.current.bearer).toBe('CUSTOMER')
    expect(result.current.payload).toEqual({})
  })
})
