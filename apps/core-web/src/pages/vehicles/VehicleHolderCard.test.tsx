import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { VehicleHolderCard } from './VehicleHolderCard'
import type { VehicleDetailResponse } from './vehicle-detail-model'

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/features/actions/use-record-action-navigation', () => ({ useRecordActionNavigation: () => ({}) }))
vi.mock('@/features/actions/RegistryActionButton', () => ({ RegistryActionButton: () => <button type='button'>change</button> }))

function renderCard(customer: Record<string, unknown> | null) {
  return render(
    <MemoryRouter>
      <VehicleHolderCard vehicle={{ id: 'veh-1', customer } as unknown as VehicleDetailResponse} />
    </MemoryRouter>,
  )
}

const andrea = { id: 'c1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner', phone: '', email: null }

afterEach(cleanup)

describe('VehicleHolderCard main contact (AUT-1766)', () => {
  it('shows the customer phone and e-mail as tel:/mailto: links', () => {
    renderCard({ ...andrea, phone: '+43 660 1234567', email: 'a@steiner.test' })

    expect(screen.getByRole('link', { name: /\+43 660 1234567/ })).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByRole('link', { name: /a@steiner.test/ })).toHaveAttribute('href', 'mailto:a@steiner.test')
    expect(screen.queryByRole('button', { name: / ändern$/ })).not.toBeInTheDocument()
  })

  it('opens the further numbers of the holder (AUT-4905)', () => {
    renderCard({ ...andrea, phone: '+43 660 1234567', further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }] })
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))

    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('shows no contact links when the customer has no phone and no e-mail', () => {
    renderCard(andrea)

    expect(document.querySelector('a[href^="tel:"], a[href^="mailto:"]')).toBeNull()
  })

  it('WHEN the vehicle has no holder THEN "unassigned" is shown', () => {
    renderCard(null)

    expect(screen.getByText(deVehicles.shared.unassigned)).toBeInTheDocument()
  })
})

describe('VehicleHolderCard owner wording (AUT-1755)', () => {
  it('labels the owner card "Halter" and never "Kunde"', () => {
    renderCard(andrea)

    expect(screen.getByText('Halter')).toBeInTheDocument()
    expect(screen.queryByText('Kunde')).not.toBeInTheDocument()
  })
})
