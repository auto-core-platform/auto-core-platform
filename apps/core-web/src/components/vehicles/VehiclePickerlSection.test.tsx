import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { VehiclePickerlSection } from './VehiclePickerlSection'

const { session, useInspectionSourceConnections } = vi.hoisted(() => ({
  session: { role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' },
  useInspectionSourceConnections: vi.fn((_enabled?: boolean) => ({
    data: { data: [] },
    isLoading: false,
    isError: false,
  })),
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

vi.mock('@/api/vehicles', () => ({
  useOpenPickerlWorkshopOrder: vi.fn(() => ({ data: null, isLoading: false, isError: false })),
}))

vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
}))

vi.mock('./pickerl-suggestion', () => ({
  usePickerlSuggestionState: () => ({ suggestion: null, firstRegistrationMissing: false }),
  pickerlSuggestionReason: () => '',
}))

vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: ({ open }: { open: boolean }) => open ? <div data-testid='intake-dialog' /> : null,
}))

vi.mock('@/api/vehicle-inspection-imports', () => ({
  useInspectionSourceConnections,
}))

const { mockRecords, mockQuery } = vi.hoisted(() => ({
  mockRecords: [] as Array<Record<string, unknown>>,
  mockQuery: { isLoading: false },
}))

vi.mock('@/api/vehicle-inspection-records', () => ({
  useVehicleInspectionRecords: () => ({ data: mockRecords, isLoading: mockQuery.isLoading }),
  useCreateVehicleInspectionRecord: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}))

const unknownDue = {
  due_month: null,
  status: 'UNKNOWN' as const,
  rule_id: 'm1-legacy-pre-2027',
  warnings: [],
  last_inspected_on: null,
}

describe('VehiclePickerlSection', () => {
  afterEach(() => {
    cleanup()
    mockRecords.length = 0
    mockQuery.isLoading = false
  })

  it('shows unknown copy when pickerl status is UNKNOWN', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
          due_month: null,
          status: 'UNKNOWN',
          rule_id: 'm1-legacy-pre-2027',
          warnings: [],
          last_inspected_on: null,
          }}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText(/Erstzulassung fehlt/)).toBeInTheDocument()
    expect(screen.getAllByText('Unbekannt')).toHaveLength(1)
    expect(screen.queryByText('Fällig:')).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN no inspection is recorded THEN Unbekannt appears once and the warning is not repeated in the info icon', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
            ...unknownDue,
            warnings: [{ code: 'NO_INSPECTION_RECORDS', message: 'No inspection records.' }],
          }}
        />
      </MemoryRouter>,
    )

    expect(screen.getAllByText('Unbekannt')).toHaveLength(1)
    expect(screen.getAllByText('Keine Begutachtung erfasst — bitte letzte Plakette erfassen.')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Hinweise zur §57a-Berechnung anzeigen' })).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN an inspection is recorded THEN the due month shows once, without a repeated Plakette month', () => {
    mockRecords.push({
      id: 'record-4',
      inspected_on: '2026-12-01',
      plaketten_valid_until_month: 12,
      plaketten_valid_until_year: 2027,
      station_name: null,
      source: 'MANUAL',
    })
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{ due_month: '2027-12', status: 'OK', rule_id: 'm1-legacy-pre-2027', warnings: [], last_inspected_on: '2026-12-01' }}
        />
      </MemoryRouter>,
    )

    expect(screen.getAllByText('12/2027')).toHaveLength(1)
    expect(screen.queryByText('Plakette:')).not.toBeInTheDocument()
    expect(screen.queryByText(/Prüfstelle:/)).not.toBeInTheDocument()
    expect(screen.queryByText('Manuell')).not.toBeInTheDocument()
  })

  it('shows the user-relevant server warnings in German, an unknown warning as the server sent it, and never the developer notes', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
            due_month: '2027-03',
            status: 'OK',
            rule_id: 'm1-legacy-pre-2027',
            warnings: [
              { code: 'VEHICLE_CLASS_ASSUMED_M1', message: 'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.' },
              { code: 'WKO_GUIDANCE_NOT_RIS_VERIFIED', message: 'Interval and tolerance tables follow WKO guidance pages; they are not individually cross-checked against RIS §57a in this engine.' },
              { code: 'TRANSITION_2027_TOLERANCE', message: '2027 transition: legacy −1/+4 tolerance with late end capped at November 2027.' },
              { code: 'AUSTAUSCHPLAKETTE_NOT_TRACKED', message: 'Austauschplakette punching hint: 2027-03 (WKO §4; WKO-sourced, not RIS-verified; issuance not tracked in ACP).' },
              { code: 'SOMETHING_NEW', message: 'Neue Meldung vom Server.' },
            ],
            last_inspected_on: null,
          }}
        />
      </MemoryRouter>,
    )

    const warningsTrigger = screen.getByRole('button', { name: 'Hinweise zur §57a-Berechnung anzeigen' })
    expect(warningsTrigger.className).toContain('text-warning')
    fireEvent.click(warningsTrigger)
    expect(screen.getByText(/Übergang 2027/)).toBeInTheDocument()
    expect(screen.getByText(/Lochung 03\/2027/)).toBeInTheDocument()
    expect(screen.getByText('Neue Meldung vom Server.')).toBeInTheDocument()
    expect(screen.queryByText(/Vehicle class is not stored|Interval and tolerance|2027 transition|punching hint/)).not.toBeInTheDocument()
    expect(screen.queryByText(/M1|RIS|WKO|Engine|Fahrzeugklasse ist nicht gespeichert/)).not.toBeInTheDocument()
  })

  // The server leaves the hint out when an Austauschplakette gains nothing (example 3: a car from 2010, due 10/2027).
  it('AUT-4238: WHEN no Austauschplakette hint comes THEN the info icon names none', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
            due_month: '2027-10',
            status: 'OK',
            rule_id: 'm1-legacy-pre-2027',
            warnings: [{ code: 'TRANSITION_2027_TOLERANCE', message: '2027 transition.' }],
            last_inspected_on: '2026-10-10',
          }}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hinweise zur §57a-Berechnung anzeigen' }))
    expect(screen.getByText(/Übergang 2027/)).toBeInTheDocument()
    expect(screen.queryByText(/Austauschplakette|Lochung/)).not.toBeInTheDocument()
  })

  it('AUT-2487: WHEN only the developer notes (assumed vehicle class, WKO source) come THEN there is no info icon', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
            due_month: '2027-03',
            status: 'OK',
            rule_id: 'm1-legacy-pre-2027',
            warnings: [
              { code: 'VEHICLE_CLASS_ASSUMED_M1', message: 'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.' },
              { code: 'WKO_GUIDANCE_NOT_RIS_VERIFIED', message: 'Interval and tolerance tables follow WKO guidance pages; they are not individually cross-checked against RIS §57a in this engine.' },
            ],
            last_inspected_on: null,
          }}
        />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('button', { name: 'Hinweise zur §57a-Berechnung anzeigen' })).not.toBeInTheDocument()
    expect(screen.queryByText(/M1|RIS|WKO|Engine/)).not.toBeInTheDocument()
  })

  it('AUT-1818 offers the sticker action as a verb and opens its dialog with the same title', async () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection vehicleId='vehicle-1' />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('button', { name: 'Pickerl erfasst' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Neue Plakette eintragen' }))
    expect(await screen.findByRole('heading', { name: 'Neue Plakette eintragen' })).toBeInTheDocument()
  })

  it('links the existing open order instead of offering another intake', async () => {
    const vehiclesApi = await import('@/api/vehicles')
    vi.mocked(vehiclesApi.useOpenPickerlWorkshopOrder).mockReturnValue({
      data: { id: 'order-57a', order_number: 'WO-57A-1' },
      isLoading: false,
      isError: false,
    } as never)

    render(
      <MemoryRouter>
        <VehiclePickerlSection vehicleId='vehicle-1' />
      </MemoryRouter>,
    )

    expect(screen.getByRole('button', { name: '§57a-Auftrag öffnen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '§57a-Auftrag anlegen' })).not.toBeInTheDocument()
  })

  it('labels legacy imports and offers no edit or delete for them', () => {
    mockRecords.push({
      id: 'record-1',
      inspected_on: '2026-03-01',
      plaketten_valid_until_month: 3,
      plaketten_valid_until_year: 2028,
      station_name: null,
      source: 'LEGACY_IMPORT',
    })
    render(
      <MemoryRouter>
        <VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={null} />
      </MemoryRouter>,
    )

    expect(screen.getByText('Altdaten-Import')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /bearbeiten|löschen/i })).not.toBeInTheDocument()
  })

  it('WHEN a record was inspected on 2025-11-06 THEN the list shows 06.11.2025', () => {
    mockRecords.push({
      id: 'record-2',
      inspected_on: '2025-11-06',
      plaketten_valid_until_month: 11,
      plaketten_valid_until_year: 2026,
      station_name: null,
      source: 'LEGACY_IMPORT',
    })
    render(
      <MemoryRouter>
        <VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={null} />
      </MemoryRouter>,
    )

    expect(screen.getByText('06.11.2025')).toBeInTheDocument()
    expect(screen.queryByText('2025-11-06')).not.toBeInTheDocument()
  })

  // AUT-1760: the long station name is shown in full in a stacked entry, not in a cut-off table column.
  it('WHEN a record has a long station name THEN date, sticker, station and source are all shown', () => {
    mockRecords.push({
      id: 'record-3',
      inspected_on: '2026-03-01T00:00:00.000Z',
      plaketten_valid_until_month: 3,
      plaketten_valid_until_year: 2028,
      station_name: 'Prüfstelle Autohaus Mustermann Wien Nord',
      source: 'EBV_IMPORTED',
    })
    render(
      <MemoryRouter><VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={null} /></MemoryRouter>,
    )

    const entry = screen.getByTestId('pickerl-record')
    expect(entry).toHaveTextContent('01.03.2026')
    expect(entry).toHaveTextContent('03/2028')
    expect(entry).toHaveTextContent('Prüfstelle Autohaus Mustermann Wien Nord')
    expect(entry).toHaveTextContent('EBV importiert')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  // Regression: the records table showed a text row while loading instead of skeleton rows.
  it('WHEN the inspection records are loading THEN skeleton rows are shown instead of the text row', async () => {
    mockQuery.isLoading = true
    const { container } = render(
      <MemoryRouter><VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={unknownDue} /></MemoryRouter>,
    )

    await waitFor(() => expect(container.querySelectorAll('[data-testid="pickerl-records-loading"] .animate-pulse').length).toBeGreaterThan(0))
    expect(screen.queryByText('Noch keine Begutachtung erfasst.')).toBeNull()
  })

  // Regression: AUT-1112 — empty vehicle-detail sections have no empty-state sentence.
  it('WHEN there are no inspection records THEN no empty-state sentence is shown', () => {
    const { container } = render(
      <MemoryRouter><VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={unknownDue} /></MemoryRouter>,
    )

    expect(container.querySelector('[data-testid="pickerl-record"]')).toBeNull()
    expect(screen.queryByText('Noch keine Begutachtung erfasst.')).toBeNull()
  })

  // AUT-952: Kompakte Texte — omit Pickerl helper subtitle and OK status badge, keep due date.
  it('WHEN pickerlDue is OK THEN helper subtitle and OK badge are omitted while due month stays visible', () => {
    render(
      <MemoryRouter>
        <VehiclePickerlSection
          vehicleId='vehicle-1'
          pickerlDue={{
            due_month: '2027-03',
            status: 'OK',
            rule_id: 'm1-legacy-pre-2027',
            warnings: [],
            last_inspected_on: '2026-03-01',
          }}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('03/2027')).toBeInTheDocument()
    expect(screen.queryByText(/Fälligkeit aus Erstzulassung/)).not.toBeInTheDocument()
    expect(screen.queryByText('OK')).not.toBeInTheDocument()
  })

  it.each([
    ['ADMIN', true],
    ['ACCOUNTING', false],
  ] as const)('%s loads the inspection sources: %s (AUT-4822)', (role, loads) => {
    session.role = role
    try {
      render(
        <MemoryRouter>
          <VehiclePickerlSection vehicleId='vehicle-1' pickerlDue={null} />
        </MemoryRouter>,
      )
      expect(useInspectionSourceConnections).toHaveBeenLastCalledWith(loads)
    } finally {
      session.role = 'ADMIN'
    }
  })
})
