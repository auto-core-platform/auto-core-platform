import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { ENTITY_ACTION_IDS, findEntityActionById, resolveEntityActionChildren } from './entity-action'
import {
  createWarrantyClaimActions,
  warrantyClaimActionId,
  type WarrantyClaimActionClaim,
  type WarrantyClaimActionContext,
  type WarrantyClaimsActionRecord,
} from './warranty-claim-actions'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const definitions = createWarrantyClaimActions(t)

function claim(id: string, status: WarrantyClaimActionClaim['status']): WarrantyClaimActionClaim {
  return { id, type: 'GARANTIE', status, updatedAt: '2026-11-20T10:00:00.000Z' }
}

const record: WarrantyClaimsActionRecord = {
  id: 'order-1',
  claims: [claim('draft-1', 'DRAFT'), claim('sent-1', 'SUBMITTED_EXTERNALLY'), claim('closed-1', 'CLOSED'), claim('no-1', 'REJECTED'), claim('yes-1', 'APPROVED')],
}

function childIds(actionId: string) {
  const definition = definitions.find((candidate) => candidate.id === actionId)
  return (resolveEntityActionChildren(definition?.children, record, { navigate: vi.fn() }) ?? []).map(
    (child) => child.id,
  )
}

describe('warranty claim registry actions', () => {
  // Catches a palette that offers a status change the editor does not (e.g. approving a draft).
  it.each([
    [ENTITY_ACTION_IDS.warrantyClaimPrint, ['draft1', 'sent1', 'closed1', 'no1', 'yes1']],
    [ENTITY_ACTION_IDS.warrantyClaimSubmit, ['draft1']],
    [ENTITY_ACTION_IDS.warrantyClaimApprove, ['sent1']],
    [ENTITY_ACTION_IDS.warrantyClaimReject, ['sent1']],
    [ENTITY_ACTION_IDS.warrantyClaimClose, ['draft1', 'sent1', 'no1', 'yes1']],
    [ENTITY_ACTION_IDS.warrantyClaimRefile, ['no1']],
    [ENTITY_ACTION_IDS.warrantyClaimRevertDecision, ['no1', 'yes1']],
    [ENTITY_ACTION_IDS.warrantyClaimUseLinesTotal, ['draft1']],
    [ENTITY_ACTION_IDS.warrantyClaimDelete, ['draft1']],
  ])('offers %s for the claims whose status allows it', (actionId, claims) => {
    expect(childIds(actionId)).toEqual(claims.map((segment) => `${actionId}.${segment}`))
  })

  it('withholds every claim action from a technician', () => {
    for (const definition of definitions) expect(definition.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('runs the editor handler on the page and opens the claim with ?claim and ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const close = vi.fn()
    const closeId = warrantyClaimActionId(ENTITY_ACTION_IDS.warrantyClaimClose, 'sent-1')

    const pageContext: WarrantyClaimActionContext = { navigate, page: { close } }
    findEntityActionById(definitions, closeId, record, pageContext)?.run(record, pageContext)
    expect(close).toHaveBeenCalledTimes(1)

    const paletteContext: WarrantyClaimActionContext = { navigate }
    findEntityActionById(definitions, closeId, record, paletteContext)?.run(record, paletteContext)
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/orders/order-1/garantie-kulanz?claim=sent-1&action=warrantyClaim.close.sent1',
    )
  })
})
