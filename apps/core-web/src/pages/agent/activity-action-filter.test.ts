import { describe, expect, it } from 'vitest'
import i18next from 'i18next'
import deAgent from '../../../../../locales/de/agent.json'
import {
  buildActivityActionOptions,
  OTHER_ACTIONS_VALUE,
  resolveActivityActionParams,
} from './activity-action-filter'
import { resolveDeciderId } from './agent-labels'

const options = async () => {
  const instance = i18next.createInstance()
  await instance.init({ lng: 'de', resources: { de: { agent: deAgent } }, ns: ['agent'], defaultNS: 'agent' })
  return buildActivityActionOptions(instance.getFixedT('de', 'agent'))
}

const codesOf = async (label: string) => {
  const list = await options()
  const option = list.find((entry) => entry.label === label)
  return resolveActivityActionParams(option?.value ?? 'missing', list).actionTypes?.split(',')
}

describe('activity action filter', () => {
  it('finds a shown title with every code logged under it', async () => {
    expect(await codesOf('Position hinzufügen')).toEqual(['workshop_order.add_line'])
    expect(await codesOf('Werkstatt-Terminpaket buchen')).toEqual([
      'workshop.booking_package',
      'mcp.propose_workshop_booking',
    ])
  })

  it('offers each title once and the generic title as "everything else"', async () => {
    const list = await options()
    expect(new Set(list.map((entry) => entry.label)).size).toBe(list.length)
    const params = resolveActivityActionParams(OTHER_ACTIONS_VALUE, list)
    expect(list.at(-1)?.label).toBe(deAgent.actionTypes.generic)
    expect(params.excludeActionTypes?.split(',')).toContain('mcp.propose_workshop_booking')
  })

  it('sends no action filter for "all actions"', async () => {
    expect(resolveActivityActionParams('ALL', await options())).toEqual({})
  })

  it('leaves "Decided by" empty while a proposal is only submitted', () => {
    expect(resolveDeciderId({ status: 'PROPOSED', onBehalfOfUserId: 'user-1' })).toBeNull()
    expect(resolveDeciderId({ status: 'EXECUTED', onBehalfOfUserId: 'user-1' })).toBe('user-1')
  })
})
