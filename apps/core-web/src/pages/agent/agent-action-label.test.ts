import { describe, expect, it } from 'vitest'
import i18next from 'i18next'
import deAgent from '../../../../../locales/de/agent.json'
import enAgent from '../../../../../locales/en/agent.json'
import backendActionTypes from './known-action-types.json'
import { resolveActionLabel } from './agent-action-label'

/** Types the web labels that no backend list names (kept next to the mirrored backend list). */
const WEB_ONLY_ACTION_TYPES = [
  'invoice.issue',
  'sales_order.apply_discount',
  'payment.refund_customer',
]
const KNOWN_ACTION_TYPES = [...backendActionTypes, ...WEB_ONLY_ACTION_TYPES]

const tFor = async (lng: 'de' | 'en') => {
  const instance = i18next.createInstance()
  await instance.init({
    lng,
    resources: { de: { agent: deAgent }, en: { agent: enAgent } },
    ns: ['agent'],
    defaultNS: 'agent',
    interpolation: { escapeValue: false },
  })
  return instance.getFixedT(lng, 'agent')
}

describe('resolveActionLabel', () => {
  it.each(KNOWN_ACTION_TYPES)('has a DE and EN label for %s that is not the raw type', (type) => {
    const key = type.replace(/\./g, '_')
    const de = (deAgent.actionTypes as unknown as Record<string, { label: string }>)[key]?.label
    const en = (enAgent.actionTypes as unknown as Record<string, { label: string }>)[key]?.label
    expect(de).toBeTruthy()
    expect(en).toBeTruthy()
    expect(de).not.toContain(type)
    expect(en).not.toContain(type)
  })

  it('names the order for invoice.finalize in DE and EN', async () => {
    expect(resolveActionLabel(await tFor('de'), 'invoice.finalize', 'WO-2026-0049')).toBe(
      'Rechnung zu WO-2026-0049 abschließen',
    )
    expect(resolveActionLabel(await tFor('en'), 'invoice.finalize', 'WO-2026-0049')).toBe(
      'Finalize invoice for WO-2026-0049',
    )
    expect(resolveActionLabel(await tFor('de'), 'payment.record')).toBe('Zahlung erfassen')
  })

  it('falls back to the generic label for an unknown type', async () => {
    const t = await tFor('de')
    expect(resolveActionLabel(t, 'brand_new.thing')).toBe(deAgent.actionTypes.generic)
  })

  it('names the order in EN and DE for line actions', async () => {
    expect(resolveActionLabel(await tFor('en'), 'workshop_order.add_line', 'WO-1')).toBe(
      'Add line to WO-1',
    )
    expect(resolveActionLabel(await tFor('de'), 'workshop_order.add_line', 'WO-1')).toBe(
      'Position zu WO-1 hinzufügen',
    )
  })
})
