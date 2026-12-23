import { beforeAll, describe, expect, it } from 'vitest'

import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { hasProposalWarnings, proposalWarnings } from './agent-proposal-warnings'

const MILEAGE = 'Mileage decreased compared to current recorded value'
const source = (preview_json: unknown, action_type = 'vehicle.update') =>
  ({ action_type, preview_json }) as Parameters<typeof proposalWarnings>[0]

describe('proposalWarnings (AUT-2806)', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('agent')
    await i18n.changeLanguage('de')
  })

  it('names a mileage decrease once, with old and new value in km', () => {
    const preview = {
      preview: {
        diff: [{ field: 'mileage_km', before: '35120', after: '55', warning: MILEAGE }],
        warnings: [MILEAGE],
      },
    }
    expect(proposalWarnings(source(preview))).toEqual([
      '35.120 km → 55 km: Kilometerstand ist niedriger als der aktuell erfasste Wert',
    ])
  })

  it('translates known warnings and never shows an unknown English one', () => {
    const preview = {
      result: {
        warnings: [
          'Another vehicle in this tenant has the same normalized plate (plates can be reassigned)',
          'Something new',
          { code: 'X', message: 'object warning' },
        ],
      },
    }
    expect(proposalWarnings(source(preview))).toEqual([
      'Anderes Fahrzeug mit gleichem Kennzeichen',
      'Weitere Warnung – Details prüfen',
    ])
  })

  it('warns about duplicate candidates of a new customer', () => {
    const preview = { preview: { duplicate_candidates: [{ display_name_initials: 'M. M.' }] } }
    expect(proposalWarnings(source(preview, 'customer.create'))).toEqual(['Mögliche Dublette: M. M.'])
    expect(proposalWarnings(source({ preview: { duplicate_candidates: [{}] } }, 'customer.create'))).toEqual([
      'Mögliche Kunden-Dublette',
    ])
  })

  it.each([null, {}, { preview: { warnings: [], duplicate_candidates: [], diff: [] } }, 'broken'])(
    'has no warning for %j',
    (preview) => {
      expect(hasProposalWarnings(source(preview, 'customer.create'))).toBe(false)
    },
  )
})
