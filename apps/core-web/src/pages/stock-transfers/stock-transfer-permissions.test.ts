// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { StockTransfer } from '@/api/stock-transfers'
import {
  buildMemberSiteIdSet,
  canApproveOrRejectTransfer,
  canCancelTransfer,
  canPrintDeliveryNote,
  canPrintPackingSlip,
  canReceiveTransfer,
  canReturnTransfer,
  canShipTransfer,
  canSubmitShip,
  canSuggestSourceBin,
  getLinesMissingShipSourceBins,
  hasReceiveMembership,
  hasShipMembership,
  resolveDefaultToSiteId,
  shouldShowSourceBinDetails,
} from './stock-transfer-permissions'

const baseTransfer: StockTransfer = {
  id: 'transfer-1',
  transferNumber: 'TR-2026-0001',
  fromSiteId: 'site-from',
  fromSiteName: 'Wien',
  toSiteId: 'site-to',
  toSiteName: 'München',
  status: 'REQUESTED',
  version: 1,
  requestedByUserId: 'user-1',
  requestedByMe: false,
  approvedByUserId: null,
  shippedByUserId: null,
  receivedByUserId: null,
  rejectReason: null,
  cancelReason: null,
  returnReason: null,
  note: null,
  neededBy: null,
  workshopOrderId: null,
  workshopOrderNumber: null,
  createdAt: '2026-09-17T10:00:00.000Z',
  updatedAt: '2026-09-17T10:00:00.000Z',
  lines: [
    {
      id: 'line-1',
      catalogItemId: 'item-1',
      sku: null,
      name: null,
      unit: 'pcs',
      requestedQty: '2.000',
      approvedQty: '2.000',
      shippedQty: '2.000',
      receivedQty: '0.000',
      returnedQty: '0.000',
      missingQty: '0',
      lostQty: '0',
      returningQty: '0.000',
      blockedQty: '0.000',
      wrongItemNote: null,
      sourceLocationId: null,
      destLocationId: null,
      fromBinCode: null,
      fromBinName: null,
      toBinCode: null,
      toBinName: null,
      sourceBins: null,
      availableQty: null,
      availableByBin: null,
    },
  ],
}

const requestedByMe: StockTransfer = { ...baseTransfer, requestedByMe: true }

describe('stock-transfer-permissions', () => {
  it('hides source-bin suggestion for destination-only members', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    expect(canSuggestSourceBin('site-from', memberSiteIds)).toBe(false)
    expect(canApproveOrRejectTransfer(baseTransfer, memberSiteIds, accessForRole('ADMIN'))).toBe(false)
  })

  it('allows destination-only requester to cancel', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    expect(canCancelTransfer(requestedByMe, memberSiteIds, accessForRole('TECH'))).toBe(true)
  })

  it('lets a non-admin requester (SALES) cancel own REQUESTED and APPROVED transfers', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    for (const status of ['REQUESTED', 'APPROVED'] as const) {
      expect(canCancelTransfer({ ...requestedByMe, status }, memberSiteIds, accessForRole('SALES'))).toBe(true)
    }
    expect(canCancelTransfer({ ...requestedByMe, status: 'SHIPPED' }, memberSiteIds, accessForRole('SALES'))).toBe(false)
  })

  it('blocks destination-only non-requester cancel', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    expect(canCancelTransfer(baseTransfer, memberSiteIds, accessForRole('TECH'))).toBe(false)
    expect(canCancelTransfer(baseTransfer, memberSiteIds, accessForRole('ADMIN'))).toBe(false)
  })

  it('allows from-site admin to cancel even when not the requester', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-from'])
    expect(canCancelTransfer(baseTransfer, memberSiteIds, accessForRole('ADMIN'))).toBe(true)
    expect(canCancelTransfer(baseTransfer, memberSiteIds, accessForRole('TECH'))).toBe(false)
  })

  it('allows from-site admins to approve and ship on the active from site', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-from'])
    const approvedTransfer = { ...baseTransfer, status: 'APPROVED' as const }
    expect(canApproveOrRejectTransfer(baseTransfer, memberSiteIds, accessForRole('ADMIN'))).toBe(true)
    expect(hasShipMembership(approvedTransfer, memberSiteIds)).toBe(true)
    expect(canShipTransfer(approvedTransfer, memberSiteIds, 'site-from')).toBe(true)
    expect(canShipTransfer(approvedTransfer, memberSiteIds, 'site-to')).toBe(false)
  })

  it('allows destination members to receive only on the active to site', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    const shippedTransfer = { ...baseTransfer, status: 'SHIPPED' as const }
    expect(hasReceiveMembership(shippedTransfer, memberSiteIds)).toBe(true)
    expect(canReceiveTransfer(shippedTransfer, memberSiteIds, 'site-to')).toBe(true)
    expect(canReceiveTransfer(shippedTransfer, memberSiteIds, 'site-from')).toBe(false)
  })

  it('WHEN everything is received or on the way back THEN the destination has no receive or return step', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    const allReturning = {
      ...baseTransfer,
      status: 'SHIPPED' as const,
      lines: [{ ...baseTransfer.lines[0]!, returningQty: '2.000' }],
    }
    expect(hasReceiveMembership(allReturning, memberSiteIds)).toBe(false)
    expect(canReceiveTransfer(allReturning, memberSiteIds, 'site-to')).toBe(false)
    expect(canReturnTransfer(allReturning, memberSiteIds, accessForRole('ADMIN'))).toBe(false)
  })

  it('redacts source-bin details for destination-only viewers', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-to'])
    expect(
      shouldShowSourceBinDetails('site-from', memberSiteIds, 'bin-wien'),
    ).toBe(false)
    expect(
      shouldShowSourceBinDetails('site-from', buildMemberSiteIdSet(['site-from']), 'bin-wien'),
    ).toBe(true)
  })

  it('allows from-site admins to return unreceived stock', () => {
    const memberSiteIds = buildMemberSiteIdSet(['site-from'])
    expect(
      canReturnTransfer({ ...baseTransfer, status: 'SHIPPED' }, memberSiteIds, accessForRole('ADMIN')),
    ).toBe(true)
    expect(
      canReturnTransfer({ ...baseTransfer, status: 'SHIPPED' }, memberSiteIds, accessForRole('TECH')),
    ).toBe(false)
  })

  it('requires a source bin for every positive-approved line before ship', () => {
    const approvedTransfer = { ...baseTransfer, status: 'APPROVED' as const }
    expect(getLinesMissingShipSourceBins(approvedTransfer, {})).toHaveLength(1)
    expect(canSubmitShip(approvedTransfer, {})).toBe(false)
    expect(canSubmitShip(approvedTransfer, { 'line-1': 'bin-from' })).toBe(true)
  })
})

describe('resolveDefaultToSiteId', () => {
  it('prefers the active site, then the first own site, and only sites of the directory', () => {
    expect(resolveDefaultToSiteId(['a', 'b'], 'b', ['a'])).toBe('b')
    expect(resolveDefaultToSiteId(['a', 'b'], null, ['a'])).toBe('a')
    expect(resolveDefaultToSiteId(['a', 'b'], 'x', ['b'])).toBe('b')
  })

  it('is empty (placeholder) while the directory is empty or lacks both sites', () => {
    expect(resolveDefaultToSiteId([], 'a', ['a'])).toBe('')
    expect(resolveDefaultToSiteId(['b'], 'x', ['y'])).toBe('')
    expect(resolveDefaultToSiteId(['b'], undefined, [])).toBe('')
  })
})

describe('stock transfer admin permission parity with the legacy OWNER/ADMIN role check', () => {
  const legacyAdminRoles = ['OWNER', 'ADMIN']
  const roles = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO'] as const
  const fromSiteMember = buildMemberSiteIdSet(['site-from'])

  it.each(roles)('%s keeps its approve, cancel and return rights as a from-site member', (role) => {
    const legacyAdmin = legacyAdminRoles.includes(role)
    const access = accessForRole(role)
    expect(canApproveOrRejectTransfer(baseTransfer, fromSiteMember, access)).toBe(legacyAdmin)
    expect(canCancelTransfer(baseTransfer, fromSiteMember, access)).toBe(legacyAdmin)
    expect(canReturnTransfer({ ...baseTransfer, status: 'SHIPPED' }, fromSiteMember, access)).toBe(legacyAdmin)
  })

  it('grants nothing to a member without a role', () => {
    const access = accessForRole(null)
    expect(canApproveOrRejectTransfer(baseTransfer, fromSiteMember, access)).toBe(false)
    expect(canCancelTransfer(baseTransfer, fromSiteMember, access)).toBe(false)
  })
})

describe('document print permissions (AUT-1684)', () => {
  const from = new Set(['site-from'])
  const to = new Set(['site-to'])
  const t = (status: StockTransfer['status']): StockTransfer => ({ ...baseTransfer, status })

  it('allows the packing slip from approval for source-site members only', () => {
    expect(canPrintPackingSlip(t('REQUESTED'), from)).toBe(false)
    expect(canPrintPackingSlip(t('APPROVED'), from)).toBe(true)
    expect(canPrintPackingSlip(t('SHIPPED'), from)).toBe(true)
    expect(canPrintPackingSlip(t('COMPLETED'), from)).toBe(false)
    expect(canPrintPackingSlip(t('APPROVED'), to)).toBe(false)
  })

  it('allows the delivery note once shipped for members of either site', () => {
    expect(canPrintDeliveryNote(t('APPROVED'), from)).toBe(false)
    expect(canPrintDeliveryNote(t('SHIPPED'), to)).toBe(true)
    expect(canPrintDeliveryNote(t('COMPLETED'), from)).toBe(true)
    expect(canPrintDeliveryNote(t('SHIPPED'), new Set(['other']))).toBe(false)
  })
})
