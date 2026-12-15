import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CheckInReviewStep } from './CheckInReviewStep'

function renderStep(vehicleLabel: string) {
  const props = {
    orderId: 'wo-1',
    orderNumber: 'WO-2026-0054',
    vehicleLabel,
    draft: { damage_markers: [], odometer: null, fuel_level: null, items_left: '', key_count: 1, warning_lights: [] },
    record: { status: 'DRAFT' },
    readOnly: true,
    signedByName: '',
    onSignedByNameChange: () => undefined,
    acknowledged: false,
    onAcknowledgedChange: () => undefined,
    signaturePadRef: { current: null },
    media: [],
    localPreviewUrls: {},
    missing: [],
  }
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckInReviewStep {...(props as unknown as Parameters<typeof CheckInReviewStep>[0])} />
    </QueryClientProvider>,
  )
}

describe('CheckInReviewStep subtitle (AUT-2333)', () => {
  it('shows order number and vehicle label', () => {
    renderStep('2019 Skoda Octavia')
    expect(screen.getByText('Auftrag WO-2026-0054 · 2019 Skoda Octavia')).toBeInTheDocument()
  })

  it('leaves no dangling separator for a vehicle without make/model/year', () => {
    renderStep('')
    expect(screen.getByText('Auftrag WO-2026-0054')).toBeInTheDocument()
  })
})
