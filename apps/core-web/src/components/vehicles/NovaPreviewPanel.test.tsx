import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { useNovaCalculate } = vi.hoisted(() => ({
  useNovaCalculate: vi.fn(),
}))

vi.mock('@/api/nova', () => ({ useNovaCalculate }))

import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { NovaPreviewPanel } from './NovaPreviewPanel'

describe('NovaPreviewPanel', () => {
  const calculate = vi.fn()
  const reset = vi.fn()

  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    useNovaCalculate.mockReturnValue({
      mutate: calculate,
      reset,
      data: undefined,
      error: null,
      isPending: false,
    })
  })

  it('submits the vehicle ID and net price for a calculation', () => {
    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2025-01-02"
        co2Wltp={160}
        co2Nedc={null}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '25000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculate).toHaveBeenCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 25000,
    })
  })

  it('shows the tariff, applied rules, and adviser note for an unverified rule', async () => {
    useNovaCalculate.mockReturnValue({
      mutate: calculate,
      reset,
      data: {
        novaAmountEuro: 1234.5,
        tariffVersionId: 'at-m1-2025-h1',
        appliedRuleIds: ['tariff.co2_rate_formula'],
        warnings: ['nedc_fractional_co2_unverified'],
        hasUnverifiedRules: true,
        hasScopeLimitations: false,
        ratePercentApplied: 14,
        effectiveCo2GramsPerKm: 165.1,
      },
      error: null,
      isPending: false,
    })

    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2025-01-02"
        co2Wltp={null}
        co2Nedc={130}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '25000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    await waitFor(() => {
      expect(screen.getByText(/at-m1-2025-h1/)).toBeInTheDocument()
    })
    expect(
      screen.getByText(
        (_text, element) =>
          element?.textContent === 'Angewandte Regeln: tariff.co2_rate_formula',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Vorschau — Steuerberater-Bestätigung ausstehend'),
    ).toBeInTheDocument()
    expect(screen.queryByText('CO₂ NEDC (g/km): 130')).not.toBeInTheDocument()
  })

  it('clears a previous result when the net price changes', async () => {
    useNovaCalculate.mockReturnValue({
      mutate: calculate,
      reset,
      data: {
        novaAmountEuro: 1234.5,
        tariffVersionId: 'at-m1-2025-h2',
        appliedRuleIds: [],
        warnings: [],
        hasUnverifiedRules: false,
        hasScopeLimitations: false,
        ratePercentApplied: 12,
        effectiveCo2GramsPerKm: 160,
      },
      error: null,
      isPending: false,
    })

    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2025-01-02"
        co2Wltp={160}
        co2Nedc={null}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '25000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))
    await waitFor(() => {
      expect(screen.getByText(/at-m1-2025-h2/)).toBeInTheDocument()
    })
    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '26000' },
    })

    expect(screen.queryByText(/at-m1-2025-h2/)).not.toBeInTheDocument()
  })

  it('shows scope limitation hints for Wertentwicklung warnings', () => {
    useNovaCalculate.mockReturnValue({
      mutate: calculate,
      reset,
      data: {
        novaAmountEuro: 2100,
        tariffVersionId: 'at-m1-2026-h1',
        appliedRuleIds: ['tariff.co2_rate_formula'],
        warnings: ['wertentwicklung_not_applied', 'eu_import_tariff_hint'],
        hasUnverifiedRules: false,
        hasScopeLimitations: true,
        ratePercentApplied: 7,
        effectiveCo2GramsPerKm: 120,
      },
      error: null,
      isPending: false,
    })

    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2020-01-01"
        co2Wltp={120}
        co2Nedc={null}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '30000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(
      screen.getByText('Vorschau eingeschränkt – Wertentwicklung und EU-Importtarif nicht berechnet'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Wertentwicklung wird in dieser Vorschau nicht angewendet.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Historischer EU-Importtarif zur Erstzulassung ist in dieser Vorschau nicht enthalten.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Vorschau — Steuerberater-Bestätigung ausstehend'),
    ).not.toBeInTheDocument()
  })

  it('sends eu_used_m1 only when the user explicitly selects the 2024 slice mode', () => {
    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2024-06-01"
        co2Wltp={160}
        co2Nedc={null}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '20000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculate).toHaveBeenCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 20000,
    })

    fireEvent.click(screen.getByRole('radio', { name: /Gebrauchtwagen aus der EU/ }))
    fireEvent.change(screen.getByLabelText('Steuerereignis'), {
      target: { value: '2026-06-01' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculate).toHaveBeenLastCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 20000,
      importMode: 'eu_used_m1',
      vehicleClass: 'passenger_z3',
      driveType: 'ICE',
      emissionCycle: 'WLTP',
      co2GramsPerKm: 160,
      taxableEventDate: '2026-06-01',
      valueBasis: 'achtelung',
    })
  })

  it('keeps the standard preview enabled after leaving EU slice with incomplete known new net', () => {
    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2024-06-01"
        co2Wltp={160}
        co2Nedc={null}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    fireEvent.change(screen.getByLabelText('NoVA-Netto-Preis'), {
      target: { value: '20000' },
    })
    fireEvent.click(screen.getByRole('radio', { name: /Gebrauchtwagen aus der EU/ }))
    fireEvent.change(screen.getByLabelText('Wertentwicklung'), {
      target: { value: 'known_new_net' },
    })

    const calculateButton = screen.getByRole('button', { name: 'NoVA berechnen' })
    expect(calculateButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole('radio', { name: /Normale Berechnung/ }),
    )
    expect(calculateButton).not.toBeDisabled()

    fireEvent.click(calculateButton)
    expect(calculate).toHaveBeenCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 20000,
    })
  })

  it('shows a missing CO2 hint without raising a toast', () => {
    useNovaCalculate.mockReturnValue({
      mutate: calculate,
      reset,
      data: undefined,
      error: Object.assign(new Error('CO2 required'), { code: 'MISSING_CO2' }),
      isPending: false,
    })

    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate={null}
        co2Wltp={null}
        co2Nedc={null}
        typenscheinNo={null}
        novaClass={null}
      />,
    )

    expect(screen.getByText('CO₂ fehlt')).toBeInTheDocument()
  })

  // Regression guard (AUT-1111): NoVA preview must not repeat regulatory values or show long parenthetical mode labels.
  it('omits repeated regulatory field values and uses short scannable mode labels', () => {
    render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate="2024-06-01"
        co2Wltp={160}
        co2Nedc={130}
        typenscheinNo="TS-1"
        novaClass="STANDARD"
      />,
    )

    expect(screen.queryByText(/Erstzulassung:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/CO₂ WLTP \(g\/km\):/)).not.toBeInTheDocument()
    expect(screen.queryByText(/CO₂ NEDC \(g\/km\):/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Typenschein-Nr\.:/)).not.toBeInTheDocument()
    expect(screen.queryByText(/NoVA-Klasse:/)).not.toBeInTheDocument()

    expect(screen.getByRole('radio', { name: 'Normale Berechnung' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Gebrauchtwagen aus der EU (Import 2024)' })).toBeInTheDocument()
    // AUT-2488: plain language, no jargon labels
    expect(screen.queryByText('Vorschau-Modus')).not.toBeInTheDocument()
    expect(screen.queryByText(/EU-M1-Gebrauchtimport/)).not.toBeInTheDocument()
  })

  const transitionResult = {
    novaAmountEuro: 1450,
    tariffVersionId: 'at-m1-2026',
    appliedRuleIds: ['tariff.previous_year_contract_before_december'],
    warnings: [],
    hasUnverifiedRules: false,
    hasScopeLimitations: false,
    ratePercentApplied: 6,
    effectiveCo2GramsPerKm: 121,
    transitionRule: {
      ruleId: 'tariff.previous_year_contract_before_december',
      options: [
        {
          tariffVersionId: 'at-m1-2026',
          tariffYear: 2026,
          novaAmountEuro: 1450,
          ratePercentApplied: 6,
          appliedRuleIds: ['tariff.previous_year_contract_before_december'],
        },
        {
          tariffVersionId: 'at-m1-2027',
          tariffYear: 2027,
          novaAmountEuro: 1750,
          ratePercentApplied: 7,
          appliedRuleIds: ['tariff.co2_rate_formula'],
        },
      ],
    },
  }

  function renderPanel() {
    return render(
      <NovaPreviewPanel
        vehicleId="vehicle-1"
        firstRegistrationDate={null}
        co2Wltp={121}
        co2Nedc={null}
        typenscheinNo={null}
        novaClass="STANDARD"
        initialNetPriceEuro={30000}
      />,
    )
  }

  it('sends the delivery and contract date of the standard calculation', () => {
    renderPanel()

    fireEvent.change(screen.getByLabelText('Lieferdatum'), { target: { value: '31.03.2027' } })
    fireEvent.change(screen.getByLabelText('Schriftlicher Vertrag vom'), { target: { value: '30.11.2026' } })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculate).toHaveBeenCalledWith({
      vehicleId: 'vehicle-1',
      netPriceEuro: 30000,
      taxableEventDate: '2027-03-31',
      contractDate: '2026-11-30',
    })
  })

  it('does not calculate while the contract date is no date', () => {
    renderPanel()

    fireEvent.change(screen.getByLabelText('Schriftlicher Vertrag vom'), { target: { value: '31.11.2026' } })
    fireEvent.click(screen.getByRole('button', { name: 'NoVA berechnen' }))

    expect(calculate).not.toHaveBeenCalled()
  })

  it.each([
    ['de', 'Vertrag vor 1.12., Lieferung vor 1.4.: Vorjahrestarif wählbar', /Tarif 2026: .*\(Vorschlag\)/, /^Tarif 2027:/],
    ['en', 'Contract before 1 Dec, delivery before 1 Apr: last year\'s tariff allowed', /2026 tariff: .*\(proposed\)/, /^2027 tariff:/],
  ])('names the rule and lets the user pick the other tariff (%s)', async (language, rule, proposed, other) => {
    await i18n.changeLanguage(language)
    await ensureNamespaceLoaded('vehicles')
    useNovaCalculate.mockReturnValue({ mutate: calculate, reset, data: transitionResult, error: null, isPending: false })
    renderPanel()

    fireEvent.click(screen.getByRole('button', { name: language === 'de' ? 'NoVA berechnen' : 'Calculate NoVA' }))

    expect(screen.getByRole('group', { name: rule })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: proposed })).toBeChecked()
    expect(screen.getByText(/at-m1-2026/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: other }))

    expect(screen.getByRole('radio', { name: other })).toBeChecked()
    expect(screen.getByText(/at-m1-2027/)).toBeInTheDocument()
    expect(screen.queryByText(/at-m1-2026/)).not.toBeInTheDocument()
    await i18n.changeLanguage('de')
  })
})
