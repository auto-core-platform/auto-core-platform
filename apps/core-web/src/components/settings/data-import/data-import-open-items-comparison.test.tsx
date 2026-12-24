import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { changeUiLanguage } from '@/lib/i18n'

import { DataImportOpenItemsComparison } from './data-import-open-items-comparison'

const ONE_ROW = {
  current_count: 63,
  current_sum: '8425.00',
  current_as_of: '2026-01-16',
  current_sources: ['quelle-b'],
  incoming_count: 1,
  incoming_sum: '100.00',
  removed: 62,
  added: 0,
  changed: 1,
  large_drop: true,
  source_changed: false,
}

function panel(comparison?: Partial<typeof ONE_ROW>) {
  const job = {
    totals: comparison ? { open_items_comparison: { ...ONE_ROW, ...comparison } } : {},
  } as unknown as ImportJob
  render(<DataImportOpenItemsComparison job={job} />)
  return screen.queryByTestId('open-items-comparison')
}

describe('DataImportOpenItemsComparison', () => {
  afterEach(async () => {
    await changeUiLanguage('de')
  })

  it('shows count and sum before and after and what drops out', () => {
    const shown = panel({})
    expect(shown).toHaveTextContent(/Bisher: 63 Posten, .*8\.425,00 \(Stand 16\.01\.2026\)/)
    expect(shown).toHaveTextContent(/Neu: 1 Posten, .*100,00/)
    expect(shown).toHaveTextContent('Wegfallend: 62 · neu: 0 · geändert: 1')
    expect(shown).toHaveTextContent('Mehr als die Hälfte fällt weg')
  })

  it('names the source system the current items come from', () => {
    const shown = panel({ current_sources: ['quelle-a'], source_changed: true })
    expect(shown).toHaveTextContent('Anderes Quellsystem (bisher: quelle-a)')
  })

  it('warns about nothing for an unchanged full file', () => {
    const shown = panel({ incoming_count: 63, removed: 0, changed: 0, large_drop: false })
    expect(shown).not.toHaveTextContent('Mehr als die Hälfte fällt weg')
    expect(shown).not.toHaveTextContent('Anderes Quellsystem')
  })

  it('shows nothing without a current snapshot', () => {
    expect(panel()).toBeNull()
    expect(panel({ current_count: 0 })).toBeNull()
  })

  it('is English in the English UI', async () => {
    await changeUiLanguage('en')
    const shown = panel({})
    expect(shown).toHaveTextContent('Removed: 62 · new: 0 · changed: 1')
    expect(shown).toHaveTextContent('More than half drops out')
  })
})
