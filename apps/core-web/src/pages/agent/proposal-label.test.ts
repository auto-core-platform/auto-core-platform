import { describe, expect, it } from 'vitest'
import i18next from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import deAgent from '../../../../../locales/de/agent.json'
import { proposalPaletteItems, proposalTitle } from './proposal-label'

const t = i18next.createInstance()
await t.init({ lng: 'de', ns: ['agent'], defaultNS: 'agent', resources: { de: { agent: deAgent } } })
const tAgent = t.getFixedT('de', 'agent')

const line = (id: string, description: string, unitPrice: number, type = 'LABOR') =>
  ({
    id,
    action_type: 'workshop_order.add_line',
    status: 'PENDING',
    payload_json: { line_item: { description, type, quantity: 1, unit_price: unitPrice } },
    workshop_order_summary: {
      id: 'order-1',
      order_number: 'WO-2026-0064',
      customer_name: 'Muster GmbH',
      vehicle_registration: 'W-12345',
      vehicle_description: null,
    },
  }) as unknown as AgentProposal

describe('proposal palette labels', () => {
  it('uses the card title plus order, customer and plate', () => {
    const [item] = proposalPaletteItems(tAgent, [line('p1', 'Innenraumfilter erneuern', 38.4)])
    expect(item.label).toMatch(/^Arbeit: Innenraumfilter erneuern · €\s38,40$/)
    expect(item.description).toBe('WO-2026-0064 · Muster GmbH · W-12345')
    expect(proposalTitle(tAgent, line('p1', 'X', 1))).toMatch(/^Arbeit: X · €\s1,00$/)
  })

  it('keeps two proposals of one order apart, also with identical content', () => {
    const items = proposalPaletteItems(tAgent, [
      line('aaaa-1', 'Innenraumfilter erneuern', 38.4),
      line('bbbb-2', 'Pauschale', 10),
      line('cccc-3', 'Pauschale', 10),
    ])
    expect(new Set(items.map((item) => item.label + item.description)).size).toBe(3)
    expect(items[0].description).not.toContain('#')
    expect(items[1].description).toMatch(/ · #bbbb$/)
    expect(items[1].label).toBe(items[2].label)
  })
})
