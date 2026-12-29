import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CheckInReviewStep } from './CheckInReviewStep'

function renderStep(vehicleLabel: string, overrides: Record<string, unknown> = {}) {
  const props = {
    orderId: 'wo-1',
    orderNumber: 'WO-2026-0054',
    vehicleLabel,
    draft: {
      damage_markers: [],
      odometer: null,
      fuel_level: null,
      items_left: '',
      key_count: 1,
      warning_lights: [],
      condition: { tyre_season: 'WINTER', exterior_notes: 'Steinschlag', interior_notes: '' },
    },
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
    absence: { absent: false, reason: null, setAbsent: () => undefined, setReason: () => undefined },
    ...overrides,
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

describe('CheckInReviewStep shows what the signed record contains (AUT-3918)', () => {
  const photo = { id: 'p1', purpose: 'CHECK_IN', mime_type: 'image/png', size_bytes: 1, preview_url: 'blob:p1' }

  it('shows tyres, notes, the unmarked photo and states that no damage was recorded', () => {
    renderStep('', { media: [photo] })
    expect(screen.getByText('Winter')).toBeInTheDocument()
    expect(screen.getByText('Steinschlag')).toBeInTheDocument()
    expect(screen.getByText('Keine Schäden aufgenommen')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Foto' })).toHaveAttribute('src', 'blob:p1')
  })

  it('labels queued photos while the check-in is open, but not on the completed record', () => {
    const pendingPhotos = { p2: 'missing' }
    const { unmount } = renderStep('', { readOnly: false, pendingPhotos })
    expect(screen.getByText('Fehlt im Protokoll')).toBeInTheDocument()
    unmount()
    renderStep('', { readOnly: true, pendingPhotos })
    expect(screen.queryByText('Fehlt im Protokoll')).not.toBeInTheDocument()
  })

  it('has no photo section without photos', () => {
    renderStep('')
    expect(screen.queryByRole('heading', { name: 'Fotos' })).not.toBeInTheDocument()
  })

  it('says so when the photos could not be loaded', () => {
    renderStep('', { mediaUnavailable: true })
    expect(screen.getByRole('alert')).toHaveTextContent('Fotos konnten nicht geladen werden.')
  })
})

describe('CheckInReviewStep key tag (AUT-4041)', () => {
  it('lists the key tag of the Annahme', () => {
    renderStep('', {
      draft: {
        damage_markers: [],
        odometer: null,
        fuel_level: null,
        items_left: '',
        key_count: 1,
        key_tag: 'Haken 12',
        warning_lights: [],
        condition: { tyre_season: 'WINTER', exterior_notes: '', interior_notes: '' },
      },
    })
    expect(screen.getByText('Schlüsselanhänger')).toBeInTheDocument()
    expect(screen.getByText('Haken 12')).toBeInTheDocument()
  })
})
