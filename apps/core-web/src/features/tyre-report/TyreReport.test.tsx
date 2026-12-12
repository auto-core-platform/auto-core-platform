import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { components } from '@/api/generated/openapi'
import { TyreReport } from './TyreReport'
import { measurement } from './tyre-report.test-fixtures'

type ReasonCode = components['schemas']['TyreWheelResponseDto']['evaluation']['reasonCodes'][number]

afterEach(cleanup)

describe('TyreReport', () => {
  it.each([
    ['GOOD', 'Messwerte unauffällig', 'text-success'],
    ['RECOMMENDED', 'Empfehlung', 'text-warning'],
    ['URGENT', 'Dringender Handlungsbedarf', 'text-destructive'],
  ] as const)('displays the server status %s without reevaluating the tread', (status, label, colour) => {
    render(<TyreReport measurement={{ ...measurement, worstStatus: status, wheels: [
      { ...measurement.wheels[0], evaluation: { ...measurement.wheels[0].evaluation, status } },
    ] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(wheel).toHaveClass(colour)
    if (status === 'GOOD') {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
      expect(within(wheel).getByLabelText(label)).toBeInTheDocument()
    } else {
      expect(screen.getAllByText(label)).toHaveLength(1)
      expect(within(wheel).queryByText(label)).not.toBeInTheDocument()
      expect(within(wheel).getByLabelText(label)).toBeInTheDocument()
    }
  })

  it('labels each wheel when the wheels differ from the set status, so a single urgent wheel stands out', () => {
    const [first, second] = measurement.wheels
    const urgent = { ...first, evaluation: { ...first.evaluation, status: 'URGENT' as const } }
    const good = { ...second, evaluation: { ...second.evaluation, status: 'GOOD' as const } }
    render(<TyreReport measurement={{ ...measurement, worstStatus: 'URGENT', wheels: [urgent, good] }} />)
    const urgentWheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(urgentWheel).getByText('Dringender Handlungsbedarf')).toBeVisible()
    expect(urgentWheel).toHaveClass('text-destructive')
    expect(within(screen.getByRole('article', { name: 'Vorne rechts' })).queryByText('Dringender Handlungsbedarf')).not.toBeInTheDocument()
  })

  it('shows an urgent set status once when every wheel is urgent', () => {
    const wheels = measurement.wheels.map((wheel) => ({ ...wheel, evaluation: { ...wheel.evaluation, status: 'URGENT' as const } }))
    render(<TyreReport measurement={{ ...measurement, worstStatus: 'URGENT', wheels }} />)
    expect(screen.getAllByText('Dringender Handlungsbedarf')).toHaveLength(1)
  })

  it('highlights the minimum supplied by the server and translates reasons and DOT age', () => {
    render(<TyreReport measurement={measurement} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(wheel).getByText('3,5 mm', { selector: '[data-worst-point="true"]' })).toBeVisible()
    expect(within(wheel).getByText('Geringste Profiltiefe')).toBeVisible()
    expect(within(wheel).getByTestId('tyre-minimum-tread')).toHaveTextContent('3,5 mm')
    expect(within(screen.getByTestId('tyre-report-set-summary')).getByText('79 Monate')).toBeVisible()
    expect(within(wheel).getByText('Empfehlung: Austausch (Profil)')).toBeVisible()
    expect(within(wheel).queryByText(/keine gesetzliche Grenze/)).not.toBeInTheDocument()
    expect(screen.queryByText('TREAD_REPLACEMENT_RECOMMENDED')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('lists damages on the wheel that has them and nowhere else', () => {
    const wheels = measurement.wheels.map((wheel) =>
      wheel.position === 'FL' ? { ...wheel, damages: ['Flanke eingerissen'] } : wheel,
    )
    render(<TyreReport measurement={{ ...measurement, wheels }} />)
    const damaged = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(damaged).getByText('Schäden')).toBeVisible()
    expect(within(damaged).getByText('Flanke eingerissen')).toBeVisible()
    expect(within(screen.getByRole('article', { name: 'Vorne rechts' })).queryByText('Schäden')).not.toBeInTheDocument()
  })

  it('shows set-level fields once in the summary and not inside every wheel block', () => {
    render(<TyreReport measurement={measurement} />)
    const summary = screen.getByTestId('tyre-report-set-summary')
    for (const label of ['Marke', 'Modell', 'Größe', 'DOT', 'Saison', 'Bauart', 'Winterkennzeichnung', 'Reifenalter']) {
      expect(within(summary).getByText(label)).toBeVisible()
    }
    for (const position of ['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts']) {
      const wheel = screen.getByRole('article', { name: position })
      expect(wheel).toBeVisible()
      for (const label of ['Marke', 'Modell', 'Größe', 'DOT', 'Saison', 'Bauart', 'Winterkennzeichnung', 'Reifenalter']) {
        expect(within(wheel).queryByText(label)).not.toBeInTheDocument()
      }
    }
  })

  it('still shows a per-wheel override when one wheel differs from the set values', () => {
    const wheels = measurement.wheels.map((w) =>
      w.position === 'FR'
        ? { ...w, dot: '0524', evaluation: { ...w.evaluation, dot: { ...w.evaluation.dot!, ageMonths: 24, minimumAgeMonths: 24 } } }
        : w,
    )
    render(<TyreReport measurement={{ ...measurement, wheels }} />)
    const summary = screen.getByTestId('tyre-report-set-summary')
    expect(within(summary).getByText('1220')).toBeVisible()

    const fr = screen.getByRole('article', { name: 'Vorne rechts' })
    expect(within(fr).getByText('0524')).toBeVisible()
    expect(within(fr).getByText('24 Monate')).toBeVisible()

    const fl = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(fl).queryByText('1220')).not.toBeInTheDocument()
    expect(within(fl).queryByText('DOT')).not.toBeInTheDocument()
  })

  it('shows per-wheel sizes when front and rear axles differ (no majority)', () => {
    const wheels = measurement.wheels.map((w) => ({
      ...w,
      size: w.position === 'FL' || w.position === 'FR' ? '225/45 R18' : '255/40 R18',
    }))
    render(<TyreReport measurement={{ ...measurement, wheels }} />)
    const summary = screen.getByTestId('tyre-report-set-summary')
    expect(within(summary).queryByText('Größe')).not.toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: 'Vorne links' })).getByText('225/45 R18')).toBeVisible()
    expect(within(screen.getByRole('article', { name: 'Hinten links' })).getByText('255/40 R18')).toBeVisible()
  })

  it('shows missing legacy values as dashes rather than zero and includes SPARE only when present', () => {
    const wheel = { ...measurement.wheels[0], treadInnerMm: null, treadOuterMm: null, brand: null, dot: null }
    const { rerender } = render(<TyreReport measurement={{ ...measurement, wheels: [wheel] }} />)
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3)
    expect(within(screen.getByTestId('tyre-report-set-summary')).getByText('Reifenalter').nextElementSibling).toHaveTextContent('—')
    expect(screen.queryByRole('article', { name: 'Reserverad' })).not.toBeInTheDocument()
    rerender(<TyreReport measurement={{ ...measurement, wheels: [wheel, { ...wheel, id: 'spare', position: 'SPARE' }] }} />)
    expect(screen.getByRole('article', { name: 'Reserverad' })).toBeVisible()
  })

  it('does not render any threshold, explanation or legend block on any tyre report view', () => {
    render(<TyreReport measurement={measurement} />)
    expect(screen.queryByRole('region', { name: /Bewertung und Grenzwerte/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Bewertung und Grenzwerte/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Allgemeine Mindestprofiltiefe/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Gesetzlicher Grenzwert/)).not.toBeInTheDocument()
  })

  it('renders no reason line or OK sentence for green wheels even if reason codes are present', () => {
    const greenWheel = {
      ...measurement.wheels[0],
      evaluation: {
        ...measurement.wheels[0].evaluation,
        status: 'GOOD' as const,
        reasonCodes: ['DOT_CONDITION_CHECK_RECOMMENDED', 'AT_WINTER_RULE_NOTICE'] as ReasonCode[],
      },
    }
    render(<TyreReport measurement={{ ...measurement, worstStatus: 'GOOD', wheels: [greenWheel] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(wheel).queryByText(/Empfehlung/)).not.toBeInTheDocument()
    expect(within(wheel).queryByText(/Hinweis/)).not.toBeInTheDocument()
    expect(screen.queryByText('Messwerte unauffällig')).not.toBeInTheDocument()
  })

  it('renders exactly one reason line containing "Empfehlung" for amber wheels', () => {
    const amberWheel = {
      ...measurement.wheels[0],
      evaluation: {
        ...measurement.wheels[0].evaluation,
        status: 'RECOMMENDED' as const,
        reasonCodes: ['DOT_CONDITION_CHECK_RECOMMENDED'] as ReasonCode[],
      },
    }
    render(<TyreReport measurement={{ ...measurement, wheels: [amberWheel] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    const reasonElement = within(wheel).getByText('Empfehlung: Alter prüfen (DOT)')
    expect(reasonElement).toBeVisible()
    expect(reasonElement.textContent).toContain('Empfehlung')
  })

  it('renders exactly one short reason line for red wheels with dynamic threshold formatting', () => {
    const redWheel = {
      ...measurement.wheels[0],
      evaluation: {
        ...measurement.wheels[0].evaluation,
        status: 'URGENT' as const,
        reasonCodes: ['TREAD_BELOW_LEGAL_MINIMUM'] as ReasonCode[],
        thresholds: { ordinaryMinimumMm: 2, legalMinimumMm: 2, recommendedBelowMm: 4 },
      },
    }
    render(<TyreReport measurement={{ ...measurement, worstStatus: 'URGENT', wheels: [redWheel] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(wheel).getByText('Unter 2 mm: gesetzliches Minimum')).toBeVisible()
  })

  it('selects the worst reason when multiple reason codes are present on amber and red wheels', () => {
    // Amber wheel: tread replacement (50) vs dot check (20) -> tread replacement wins
    const amberWheel = {
      ...measurement.wheels[0],
      evaluation: {
        ...measurement.wheels[0].evaluation,
        status: 'RECOMMENDED' as const,
        reasonCodes: ['DOT_CONDITION_CHECK_RECOMMENDED', 'TREAD_REPLACEMENT_RECOMMENDED'] as ReasonCode[],
      },
    }
    // Red wheel: tread below legal min (100) vs winter insufficient (90) -> tread below legal min wins
    const redWheel = {
      ...measurement.wheels[1],
      evaluation: {
        ...measurement.wheels[1].evaluation,
        status: 'URGENT' as const,
        reasonCodes: ['AT_WINTER_TREAD_INSUFFICIENT', 'TREAD_BELOW_LEGAL_MINIMUM'] as ReasonCode[],
        thresholds: { ordinaryMinimumMm: 1.6, legalMinimumMm: 4, recommendedBelowMm: 4 },
      },
    }
    render(<TyreReport measurement={{ ...measurement, wheels: [amberWheel, redWheel] }} />)
    const amberArticle = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(amberArticle).getByText('Empfehlung: Austausch (Profil)')).toBeVisible()
    expect(within(amberArticle).queryByText(/Alter prüfen/)).not.toBeInTheDocument()

    const redArticle = screen.getByRole('article', { name: 'Vorne rechts' })
    expect(within(redArticle).getByText('Unter 1,6 mm: gesetzliches Minimum')).toBeVisible()
    expect(within(redArticle).queryByText(/kein Winterreifen mehr/)).not.toBeInTheDocument()
  })

  it('renders the wheel thumbnail only from the supplied media URLs', () => {
    render(<TyreReport measurement={{ ...measurement, wheels: [{ ...measurement.wheels[0], mediaId: 'photo-1' }] }} mediaUrls={{ 'photo-1': 'blob:photo-1' }} />)
    expect(screen.getByRole('img', { name: 'Reifenfoto: Vorne links' })).toHaveAttribute('src', 'blob:photo-1')
  })

  it('stacks usable cards at 375 px without imposing a minimum width', () => {
    const original = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    const { container } = render(<TyreReport measurement={measurement} />)
    expect(screen.getAllByRole('article')).toHaveLength(4)
    expect(container.firstChild).toHaveClass('@container', 'min-w-0')
    expect(container.querySelector('[data-testid="tyre-wheel-layout"]')).toHaveClass('grid-cols-1', '@xl:grid-cols-2', '@5xl:grid-cols-3')
    const summary = screen.getByTestId('tyre-report-set-summary')
    expect(summary).toHaveClass('min-w-0', 'grid-cols-2', '@xl:grid-cols-4')
    for (const card of screen.getAllByRole('article')) {
      expect(card).toHaveClass('@container', 'min-w-0')
    }
    const reason = within(screen.getByRole('article', { name: 'Vorne links' })).getByText('Empfehlung: Austausch (Profil)')
    expect(reason).toHaveClass('min-w-0')
    expect(reason).not.toHaveClass('whitespace-nowrap')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: original })
  })

  it('shows the AT winter rule detail only behind the info icon for AT_WINTER_RULE_NOTICE', () => {
    const atNoticeWheel = {
      ...measurement.wheels[0],
      evaluation: {
        ...measurement.wheels[0].evaluation,
        status: 'RECOMMENDED' as const,
        reasonCodes: ['AT_WINTER_RULE_NOTICE'] as ReasonCode[],
      },
    }
    render(<TyreReport measurement={{ ...measurement, wheels: [atNoticeWheel] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(wheel).getByText('AT-Winterreifenregel (< 4 mm)')).toBeVisible()
    expect(screen.queryByText(/Höhere Mindestwerte/)).not.toBeInTheDocument()
    fireEvent.click(within(wheel).getByRole('button', { name: 'Hinweis zur Winterreifenpflicht in AT' }))
    expect(screen.getByText('Höhere Mindestwerte je nach Gewicht und Bauart.')).toBeVisible()
  })

  it('explains the rating basis behind the info icon next to the title', () => {
    render(<TyreReport measurement={measurement} />)
    expect(screen.queryByText('Bewertung nach der geringsten gemessenen Profiltiefe je Rad.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('tyre-report-footnote'))
    expect(screen.getByText('Bewertung nach der geringsten gemessenen Profiltiefe je Rad.')).toBeVisible()
  })

  it('shows a single measured value as the minimum and flags uneven wear', () => {
    const single = {
      ...measurement.wheels[0], treadInnerMm: null, treadOuterMm: null, treadMiddleMm: 3.2,
      evaluation: { ...measurement.wheels[0].evaluation, minimumTreadMm: 3.2, treadPointsMeasured: 1 as const, unevenWear: true },
    }
    render(<TyreReport measurement={{ ...measurement, wheels: [single, measurement.wheels[1]] }} />)
    const wheel = screen.getByRole('article', { name: 'Vorne links' })
    expect(within(wheel).getByTestId('tyre-minimum-tread')).toHaveTextContent('3,2 mm')
    expect(within(wheel).getByTestId('tyre-uneven-wear')).toHaveTextContent('Ungleichmäßiger Verschleiß')
    const threePoint = screen.getByRole('article', { name: 'Vorne rechts' })
    expect(within(threePoint).queryByTestId('tyre-uneven-wear')).not.toBeInTheDocument()
  })
})
