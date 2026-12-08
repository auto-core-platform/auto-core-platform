// @vitest-environment node
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { createBankReconciliationActions } from './bank-reconciliation-actions'
import { createCreditNoteDraftActions, createCreditNoteListActions } from './credit-note-row-actions'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { createInvoiceSettlementActions } from './invoice-settlement-actions'
import { createStockTransferDetailActions } from './stock-transfer-actions'

const t = ((key: string) => key) as unknown as TFunction<never>

const ALL: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO']

/** Who could run each action before the registry gates moved to permission identifiers (AUT-866). */
function allowedRoles(definition: EntityActionDefinition<never, never>): FixtureRole[] {
  return ALL.filter((role) => definition.isAllowed(accessForRole(role)))
}

const OWNER_ADMIN = ['OWNER', 'ADMIN']

describe('finance and stock transfer registry gates', () => {
  it('keeps bank reconciliation actions for OWNER and ADMIN', () => {
    const actions = createBankReconciliationActions(t as TFunction<'finance'>)
    expect(actions.length).toBeGreaterThan(0)
    for (const action of actions) expect(allowedRoles(action as never)).toEqual(OWNER_ADMIN)
  })

  it('keeps credit note finalize and void for OWNER and ADMIN', () => {
    const actions = createCreditNoteDraftActions(t as TFunction<'finance'>)
    for (const action of Object.values(actions)) expect(allowedRoles(action as never)).toEqual(OWNER_ADMIN)
  })

  it('allows credit note create (list button and Cmd+K) for OWNER and ADMIN only', () => {
    const { create } = createCreditNoteListActions(t as TFunction<'finance'>)
    expect(allowedRoles(create as never)).toEqual(OWNER_ADMIN)
  })

  it('keeps settlement, reconcile and fiscal receipt cancel for OWNER and ADMIN', () => {
    const actions = createInvoiceSettlementActions(t as TFunction<'finance'>)
    for (const action of Object.values(actions)) expect(allowedRoles(action as never)).toEqual(OWNER_ADMIN)
  })

  it('keeps stock transfer approve and reject for OWNER and ADMIN', () => {
    const actions = createStockTransferDetailActions(t as never)
    const gated = actions.filter((action) =>
      [ENTITY_ACTION_IDS.stockTransferApprove, ENTITY_ACTION_IDS.stockTransferReject].some((id) => id === action.id),
    )
    expect(gated).toHaveLength(2)
    for (const action of gated) expect(allowedRoles(action as never)).toEqual(OWNER_ADMIN)
  })

  // The old gate was any signed-in role, but the backend never admitted TECH or DEMO to these operations.
  it('limits stock transfer cancel, ship, receive and return to OWNER, ADMIN and SALES', () => {
    const actions = createStockTransferDetailActions(t as never)
    const gated = actions.filter((action) =>
      [
        ENTITY_ACTION_IDS.stockTransferCancel,
        ENTITY_ACTION_IDS.stockTransferShip,
        ENTITY_ACTION_IDS.stockTransferReceive,
        ENTITY_ACTION_IDS.stockTransferReturn,
      ].some((id) => id === action.id),
    )
    expect(gated).toHaveLength(4)
    for (const action of gated) expect(allowedRoles(action as never)).toEqual(['OWNER', 'ADMIN', 'SALES'])
  })

  it('denies every gate to a member without a role', () => {
    const none = accessForRole(null)
    const definitions = [
      ...createBankReconciliationActions(t as TFunction<'finance'>),
      ...createStockTransferDetailActions(t as never),
    ]
    for (const definition of definitions) expect(definition.isAllowed(none)).toBe(false)
  })
})
