import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { ENTITY_ACTION_IDS } from './entity-action'
import { createTyrePrepareActions, createWorkshopCommandActions, createWorkshopScanLabelAction } from './workshop-command-actions'

describe('workshop-command-actions', () => {
  const t = ((key: string) => key) as TFunction<'workshop'>
  const definitions = createWorkshopCommandActions(t)

  it('exposes all workshopCommand action IDs', () => {
    const ids = definitions.map((action) => action.id)
    expect(ids).toEqual([
      ENTITY_ACTION_IDS.workshopCommandApply,
      ENTITY_ACTION_IDS.workshopCommandApplyNow,
      ENTITY_ACTION_IDS.workshopCommandReview,
      ENTITY_ACTION_IDS.workshopCommandDictate,
      ENTITY_ACTION_IDS.workshopCommandEdit,
      ENTITY_ACTION_IDS.workshopCommandReset,
      ENTITY_ACTION_IDS.workshopCommandChoose,
      ENTITY_ACTION_IDS.workshopCommandOpenOrders,
      ENTITY_ACTION_IDS.workshopCommandExit,
    ])
  })

  it('restricts apply and applyNow to OWNER and ADMIN', () => {
    const applyAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandApply)!
    const applyNowAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandApplyNow)!

    expect(applyAction.isAllowed(accessForRole('OWNER'))).toBe(true)
    expect(applyAction.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(applyAction.isAllowed(accessForRole('SALES'))).toBe(false)
    expect(applyAction.isAllowed(accessForRole('TECH'))).toBe(false)

    expect(applyNowAction.isAllowed(accessForRole('OWNER'))).toBe(true)
    expect(applyNowAction.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(applyNowAction.isAllowed(accessForRole('SALES'))).toBe(false)
    expect(applyNowAction.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('allows command mode review actions for OWNER, ADMIN, and SALES', () => {
    const reviewAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandReview)!
    const dictateAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandDictate)!

    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(reviewAction.isAllowed(accessForRole(role))).toBe(true)
      expect(dictateAction.isAllowed(accessForRole(role))).toBe(true)
    }
    for (const role of ['TECH', 'DEMO', null] as const) {
      expect(reviewAction.isAllowed(accessForRole(role))).toBe(false)
      expect(dictateAction.isAllowed(accessForRole(role))).toBe(false)
    }
  })

  it('runs action handlers from context', async () => {
    const record = { commandId: 'c1' }
    const apply = vi.fn()
    const applyNow = vi.fn()
    const applyAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandApply)!
    const applyNowAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandApplyNow)!

    await applyAction.run(record, { apply })
    expect(apply).toHaveBeenCalled()

    await applyNowAction.run(record, { applyNow })
    expect(applyNow).toHaveBeenCalled()
  })

  it('maps choose and reset labels to command.choose and command.reset', () => {
    const resetAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandReset)!
    const chooseAction = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopCommandChoose)!
    expect(resetAction.label).toBe('command.reset')
    expect(chooseAction.label).toBe('command.choose')
  })

  describe('scan tyre label (AUT-1136)', () => {
    const scan = createWorkshopScanLabelAction(((key: string) => key) as TFunction<'inventory'>)

    it('is a registered action that opens the scanner sheet', () => {
      const openScanner = vi.fn()
      expect(scan.id).toBe(ENTITY_ACTION_IDS.workshopScanTyreLabel)
      expect(scan.label).toBe('tyreStorage.scan.action')

      scan.run({}, { openScanner })

      expect(openScanner).toHaveBeenCalledTimes(1)
    })

    it('is offered to signed-in members including TECH, not to signed-out users', () => {
      for (const role of ['OWNER', 'ADMIN', 'SALES', 'TECH'] as const) {
        expect(scan.isAllowed(accessForRole(role))).toBe(true)
      }
      expect(scan.isAllowed(accessForRole(null))).toBe(false)
    })
  })
})

describe('tyre prepare actions (AUT-1140)', () => {
  const t = ((key: string) => key) as TFunction<'inventory'>
  const definitions = createTyrePrepareActions(t)
  const mark = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopTyrePrepareMark)!
  const unmark = definitions.find((a) => a.id === ENTITY_ACTION_IDS.workshopTyrePrepareUnmark)!

  it('WHEN Cmd+K "Als bereitgestellt markieren" is used on a selected row THEN the row toggle (same mutation and undo) runs', () => {
    const toggle = vi.fn()
    mark.run({ prepared: false }, { toggle })
    unmark.run({ prepared: true }, { toggle })
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it('offers mark on an open row and unmark on a prepared row only', () => {
    expect(mark.isEnabled({ prepared: false })).toBe(true)
    expect(mark.isEnabled({ prepared: true })).toBe(false)
    expect(unmark.isEnabled({ prepared: true })).toBe(true)
    expect(unmark.isEnabled({ prepared: false })).toBe(false)
  })

  it('uses the permission tyre.set.inspect (role matrix)', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES', 'TECH'] as const) {
      expect(mark.isAllowed(accessForRole(role))).toBe(true)
      expect(unmark.isAllowed(accessForRole(role))).toBe(true)
    }
    for (const role of ['ACCOUNTING', 'DEMO', null] as const) {
      expect(mark.isAllowed(accessForRole(role))).toBe(false)
      expect(unmark.isAllowed(accessForRole(role))).toBe(false)
    }
  })
})
