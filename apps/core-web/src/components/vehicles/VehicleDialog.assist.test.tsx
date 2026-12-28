import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import enVehicles from '../../../../../locales/en/vehicles.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { fetchWithAuth } from '@/api/client'
import { VehicleDialog } from './VehicleDialog'

registerGermanUiForTests()

const session = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(session.role as 'ADMIN') }
})
vi.mock('@/components/sales/CustomerSearch', () => ({ CustomerSearch: () => null }))
vi.mock('@/components/CapabilityGate', () => ({ CapabilityGate: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('@/components/custom-fields/CreateCustomFieldsSection', () => ({ CreateCustomFieldsSection: () => null }))

const VIN = 'WVWZZZSYNTH000001'
const field = (normalized: unknown) => ({ raw: null, normalized, uncertainty: 0.05 })
const intake = {
  id: 'int-1',
  state: 'AWAITING_REVIEW',
  evidence: {
    documentKind: 'AT_ZULASSUNGSSCHEIN',
    warnings: [] as string[],
    fields: {
      plate: field('W-1234'),
      vin: field(VIN),
      make: field('Synthetic'),
      model: field('Demo'),
      year: field(2019),
      firstRegistration: field('2019-03-12'),
      nationalcode: field('NC1001'),
      holder: field({ firstName: 'pilot', lastName: 'customer' }),
    },
  },
}

const server = { upload: true, identity: true, intake, uploadStatus: 201 }
const calls: string[] = []

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  session.role = 'ADMIN'
  Object.assign(server, { upload: true, identity: true, intake, uploadStatus: 201 })
  calls.length = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url.endsWith('/registration-intakes/availability')) return json({ available: server.upload })
    if (url.includes('/identity-lookup')) {
      return json({ available: server.identity, suggestion: server.identity ? { make: 'Volkswagen', year: 2024 } : null })
    }
    if (init?.method === 'DELETE') return new Response(null, { status: 204 })
    if (url.endsWith('/registration-intakes')) {
      return server.uploadStatus === 201 ? json(server.intake, 201) : json({ message: 'kaputt' }, server.uploadStatus)
    }
    return json({ data: [] })
  })
})
afterEach(() => cleanup())

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <VehicleDialog open />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
const type = (name: string, value: string) => fireEvent.change(input(name), { target: { value } })
const uploadButton = () => screen.findByRole('button', { name: deVehicles.scan.upload })
const pick = (...names: string[]) =>
  fireEvent.change(screen.getByTestId('vehicle-scan-input'), {
    target: { files: names.map((name) => new File(['x'], name, { type: 'image/jpeg' })) },
  })

describe('VehicleDialog registration upload (AUT-3644)', () => {
  it('WHEN a certificate is uploaded THEN empty fields are filled, every value is listed and the document deleted', async () => {
    open()
    await uploadButton()
    type('make', 'Opel')

    pick('front.jpg', 'back.jpg')

    await screen.findByTestId('vehicle-scan-result')
    expect(input('plate').value).toBe('W-1234')
    expect(input('vin').value).toBe(VIN)
    expect(input('model').value).toBe('Demo')
    expect(input('year').value).toBe('2019')
    // Typed by hand before the upload: stays.
    expect(input('make').value).toBe('Opel')
    expect(screen.getByTestId('vehicle-scan-row-make')).toHaveTextContent(`Synthetic${deVehicles.scan.kept}`)
    expect(screen.getByTestId('vehicle-scan-row-holder')).toHaveTextContent(`pilot customer${deVehicles.scan.unsaved}`)
    // A filled field needs no status text.
    expect(screen.getByTestId('vehicle-scan-row-plate').textContent).toBe(`${deVehicles.dialog.plate}W-1234`)
    // "Weitere Angaben" opens, so the first registration can be checked.
    expect(screen.getByDisplayValue('12.03.2019')).toBeInTheDocument()
    expect(screen.getByDisplayValue('NC1001')).toBeInTheDocument()
    await waitFor(() => expect(calls).toContain('DELETE /api/workshop/registration-intakes/int-1'))
  })

  it.each([
    ['another document', { ...intake, evidence: { ...intake.evidence, documentKind: 'OTHER' } }],
    ['an illegible scan', { ...intake, evidence: { ...intake.evidence, warnings: ['ILLEGIBLE'] } }],
    ['a failed read', { id: 'int-1', state: 'FAILED' }],
  ])('fills nothing from %s and says so', async (_name, response) => {
    server.intake = response as typeof intake
    open()
    await uploadButton()

    pick('front.jpg')

    expect(await screen.findByRole('alert')).toHaveTextContent(deVehicles.scan.unreadable)
    expect(input('plate').value).toBe('')
    expect(screen.queryByTestId('vehicle-scan-result')).not.toBeInTheDocument()
  })

  it('names a refused upload and refuses more than two files without sending them', async () => {
    server.uploadStatus = 400
    open()
    await uploadButton()

    pick('front.jpg')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(calls).toContain('POST /api/workshop/registration-intakes')

    calls.length = 0
    pick('1.jpg', '2.jpg', '3.jpg')
    expect(await screen.findByRole('alert')).toHaveTextContent(deVehicles.scan.tooManyFiles)
    expect(calls).toEqual([])
  })

  it('WHEN no provider is set up THEN no upload and no suggestion are shown and typing works as before', async () => {
    server.upload = false
    server.identity = false
    open()
    type('vin', VIN)
    type('make', 'Opel')

    await waitFor(() => expect(calls.some((call) => call.includes(`identity-lookup?vin=${VIN}`))).toBe(true))
    expect(screen.queryByRole('button', { name: deVehicles.scan.upload })).not.toBeInTheDocument()
    expect(screen.queryByTestId('vehicle-vin-suggestion')).not.toBeInTheDocument()
    expect(input('make').value).toBe('Opel')
  })

  it('asks for neither provider without the permission', async () => {
    session.role = 'TECH'
    open()
    type('vin', VIN)

    expect(calls.filter((call) => /availability|identity-lookup/.test(call))).toEqual([])
  })

  it('has both languages for the upload and the suggestion', () => {
    expect(Object.keys(enVehicles.scan)).toEqual(Object.keys(deVehicles.scan))
    expect(Object.keys(enVehicles.vinSuggestion)).toEqual(Object.keys(deVehicles.vinSuggestion))
  })
})

describe('VehicleDialog VIN suggestion (AUT-3644)', () => {
  const suggestion = () => screen.findByTestId('vehicle-vin-suggestion')

  it('WHEN a valid VIN is typed THEN make and year are proposed and applied only on request', async () => {
    open()
    type('vin', VIN)

    expect(await suggestion()).toHaveTextContent('Volkswagen, 2024')
    expect(input('make').value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: deVehicles.vinSuggestion.apply }))

    expect(input('make').value).toBe('Volkswagen')
    expect(input('year').value).toBe('2024')
    expect(screen.queryByRole('button', { name: deVehicles.vinSuggestion.apply })).not.toBeInTheDocument()
  })

  it('fills only the empty field and offers nothing to apply once both are typed', async () => {
    open()
    type('make', 'Opel')
    type('vin', VIN)
    await suggestion()

    fireEvent.click(screen.getByRole('button', { name: deVehicles.vinSuggestion.apply }))

    expect(input('make').value).toBe('Opel')
    expect(input('year').value).toBe('2024')
    expect(screen.queryByRole('button', { name: deVehicles.vinSuggestion.apply })).not.toBeInTheDocument()
  })

  it('does not ask for an incomplete VIN', async () => {
    open()
    type('vin', 'WVWZZZ')

    expect(calls.some((call) => call.includes('?vin='))).toBe(false)
  })
})
