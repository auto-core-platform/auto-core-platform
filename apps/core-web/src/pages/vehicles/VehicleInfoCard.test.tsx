import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ReactNode } from 'react'
import type { EffectiveCapabilities } from '@/api/auth-session'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { VehicleInfoCard } from './VehicleInfoCard'
import type { VehicleDetailResponse } from './vehicle-detail-model'

const mocks = vi.hoisted(() => ({
  capabilities: null as EffectiveCapabilities | null,
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: mocks.capabilities } }),
}))
vi.mock('@/components/vehicles/VehiclePickerlSection', () => ({ VehiclePickerlSection: () => <div>Pickerl section</div> }))
vi.mock('@/components/vehicles/NovaPreviewPanel', () => ({ NovaPreviewPanel: () => <div>NoVA preview</div> }))
vi.mock('@/components/vehicles/VehicleRegulatorySection', () => ({
  VehicleRegulatorySection: ({
    renderInlineField,
  }: {
    renderInlineField?: (
      field: string,
      label: string,
      value: string,
      onSave: (next: string) => Promise<void>,
    ) => ReactNode
  }) => (
    <div>
      <div>Regulatory section</div>
      {renderInlineField?.('co2_wltp_g_km', 'CO₂ WLTP (g/km)', '', async () => undefined)}
      {renderInlineField?.('first_registration_date', 'Erstzulassung-Feld', '2021-04-10', async () => undefined)}
    </div>
  ),
}))
vi.mock('@/components/vehicles/VehicleGewaehrleistungSection', () => ({ VehicleGewaehrleistungSection: () => null }))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({ TyreSetsSummary: () => null }))
vi.mock('./useVehicleDetailMutations', () => ({
  useVehicleFieldSaves: () => ({ saveVehicleField: vi.fn(), saveRegulatoryField: vi.fn(), failures: [], retry: vi.fn(), dismiss: vi.fn() }),
}))

const vehicle = {
  id: 'veh-1',
  year: 2018,
  make: 'Audi',
  model: 'A4',
  pickerl_due: null,
  sales: [],
  customer: null,
} as unknown as VehicleDetailResponse

function renderCard(card: VehicleDetailResponse = vehicle) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VehicleInfoCard vehicle={card} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('VehicleInfoCard country-specific sections (AUT-686)', () => {
  it('shows the Pickerl section but never the NoVA preview when both capabilities are on (AUT-2488)', () => {
    mocks.capabilities = { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true }

    renderCard()

    expect(screen.getByText('Pickerl section')).toBeInTheDocument()
    expect(screen.queryByText('NoVA preview')).not.toBeInTheDocument()
  })

  // Regression guard: the card used to render these sections regardless of the capability.
  it.each([
    ['pickerl57a and nova are off', { nova: false, pickerl57a: false, kaufvertragAt: false, willhabenExport: false }],
    ['capabilities are null', null],
  ])('hides the Pickerl section and NoVA preview when %s', (_case, capabilities) => {
    mocks.capabilities = capabilities

    renderCard()

    expect(screen.queryByText('Pickerl section')).not.toBeInTheDocument()
    expect(screen.queryByText('NoVA preview')).not.toBeInTheDocument()
    expect(screen.getByText('Regulatory section')).toBeInTheDocument()
  })

  // Regression guard (AUT-1111): regulatory inline fields must not repeat "Zum Bearbeiten klicken".
  it('renders em-dash instead of repeating click-to-edit on empty regulatory fields', () => {
    mocks.capabilities = null

    renderCard()

    const labelEl = screen.getByText('CO₂ WLTP (g/km)')
    expect(labelEl.parentElement?.querySelector('button')).toHaveTextContent(deCommon.placeholders.missing)
    expect(screen.queryByText(deCommon.inlineEdit.emptyText)).not.toBeInTheDocument()
  })
})

describe('VehicleInfoCard first registration date (AUT-1759)', () => {
  it('WHEN the first registration is 2021-04-10 THEN it is shown as 10.04.2021', () => {
    mocks.capabilities = null

    renderCard()

    const field = screen.getByText('Erstzulassung-Feld').parentElement
    expect(field?.querySelector('button')).toHaveTextContent('10.04.2021')
    expect(screen.queryByText('2021-04-10')).not.toBeInTheDocument()
  })
})

describe('VehicleInfoCard main contact (AUT-1766)', () => {
  it('shows the customer phone and e-mail as tel:/mailto: links', () => {
    renderCard({
      ...vehicle,
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner', phone: '+43 660 1234567', email: 'a@steiner.test' },
    } as unknown as VehicleDetailResponse)

    expect(screen.getByRole('link', { name: /\+43 660 1234567/ })).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByRole('link', { name: /a@steiner.test/ })).toHaveAttribute('href', 'mailto:a@steiner.test')
    expect(screen.queryByRole('button', { name: / ändern$/ })).not.toBeInTheDocument()
  })

  it('shows no contact links when the customer has no phone and no e-mail', () => {
    renderCard({
      ...vehicle,
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner', phone: '', email: null },
    } as unknown as VehicleDetailResponse)

    expect(document.querySelector('a[href^="tel:"], a[href^="mailto:"]')).toBeNull()
  })
})

describe('VehicleInfoCard owner wording (AUT-1755)', () => {
  it('labels the owner row "Halter" and never "Kunde"', () => {
    renderCard({
      ...vehicle,
      customer: { id: 'c1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner', phone: '', email: null },
    } as unknown as VehicleDetailResponse)

    expect(screen.getByText('Halter')).toBeInTheDocument()
    expect(screen.queryByText('Kunde')).not.toBeInTheDocument()
  })
})

describe('VehicleInfoCard short chassis number (AUT-3647)', () => {
  const editVin = (year: number, draft: string) => {
    renderCard({ ...vehicle, year, vin: null } as unknown as VehicleDetailResponse)
    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.empty.vin }))
    fireEvent.change(screen.getByRole('textbox', { name: deVehicles.detail.aria.vin }), { target: { value: draft } })
  }

  it('hints at a short number on a vehicle built before 1981', () => {
    editVin(1968, '8113456')

    expect(screen.getByText(new RegExp(deVehicles.dialog.vinShort))).toBeInTheDocument()
  })

  it('gives no hint on a newer vehicle', () => {
    editVin(2018, '8113456')

    expect(screen.queryByText(new RegExp(deVehicles.dialog.vinShort))).not.toBeInTheDocument()
  })
})
