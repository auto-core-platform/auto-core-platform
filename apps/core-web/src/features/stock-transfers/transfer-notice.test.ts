import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { showTransferNotice } from './transfer-notice'

vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))

registerGermanUiForTests()

const transfer = {
  transferNumber: 'TR-2026-0007',
  fromSiteId: 'vie',
  fromSiteName: 'Wien',
  toSiteId: 'gra',
  toSiteName: 'Graz',
  lines: [{}, {}, {}],
}

describe('showTransferNotice', () => {
  beforeEach(() => vi.mocked(toast.info).mockClear())

  it('tells the source site Wien about a new request from Graz', () => {
    showTransferNotice('CREATED', { ...transfer, status: 'REQUESTED' }, 'vie')
    expect(toast.info).toHaveBeenCalledWith('Neue Anfrage TR-2026-0007 aus Graz', expect.anything())
  })

  it('tells the requesting site about shipment with the position count', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'SHIPPED' }, 'gra')
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 versendet (3 Pos.)', expect.anything())
  })

  it('tells the requesting site about a rejection with the reason', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'REJECTED', rejectReason: 'Nicht lieferbar' }, 'gra')
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 abgelehnt: Nicht lieferbar', expect.anything())
  })

  it('names no reason when a rejection has none', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'REJECTED', rejectReason: null }, 'gra')
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 abgelehnt', expect.anything())
  })

  it('stays silent at a site the update is not meant for', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'SHIPPED' }, 'vie')
    expect(toast.info).not.toHaveBeenCalled()
  })

  const difference = {
    ...transfer,
    status: 'SHIPPED',
    notice: {
      kind: 'DISCREPANCY',
      siteId: 'vie',
      reason: 'NOT_ARRIVED',
      lines: [{ sku: 'BRK-1', name: 'Bremsbelag', quantity: '2' }],
    },
  }

  it('tells the source site Wien to stop packing a cancelled request (AUT-3555)', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'CANCELLED', notice: { kind: 'CANCELLED', siteId: 'vie' } }, 'vie')
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 storniert – nicht mehr packen', expect.anything())
  })

  it('stays silent for a cancellation before approval, which reports nothing (AUT-3555)', () => {
    showTransferNotice('UPDATED', { ...transfer, status: 'CANCELLED' }, 'vie')
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('tells the source site part, quantity and reason of a difference (AUT-3555)', () => {
    showTransferNotice('UPDATED', difference, 'vie')
    expect(toast.info).toHaveBeenCalledWith(
      'TR-2026-0007 Differenz (Nicht angekommen): 2× BRK-1 Bremsbelag',
      expect.anything(),
    )
  })

  it('does not repeat the shipment notice at the destination for a difference (AUT-3555)', () => {
    showTransferNotice('UPDATED', difference, 'gra')
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('tells the order site that the parts for the order arrived (AUT-3555)', () => {
    showTransferNotice(
      'UPDATED',
      { ...transfer, status: 'COMPLETED', workshopOrderNumber: 'WO-7', notice: { kind: 'RECEIVED', siteId: 'gra' } },
      'gra',
    )
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 für WO-7 eingetroffen', expect.anything())
  })

  it('tells the order site, not the destination, when the order belongs elsewhere (AUT-3555)', () => {
    const received = {
      ...transfer,
      status: 'COMPLETED',
      workshopOrderNumber: 'WO-7',
      notice: { kind: 'RECEIVED', siteId: 'vie' },
    }
    showTransferNotice('UPDATED', received, 'gra')
    expect(toast.info).not.toHaveBeenCalled()
    showTransferNotice('UPDATED', received, 'vie')
    expect(toast.info).toHaveBeenCalledWith('TR-2026-0007 für WO-7 eingetroffen', expect.anything())
  })

  it.each([
    ['de', 'TR-2026-0007 Differenz (Nicht angekommen): 1,234× OIL Motoröl'],
    ['en', 'TR-2026-0007 difference (Not arrived): 1.234× OIL Motoröl'],
  ])('writes a fractional quantity in the number format of %s (AUT-3555)', async (language, message) => {
    await changeUiLanguage(language as 'de' | 'en')
    showTransferNotice(
      'UPDATED',
      { ...difference, notice: { ...difference.notice, lines: [{ sku: 'OIL', name: 'Motoröl', quantity: '1.234' }] } },
      'vie',
    )
    expect(toast.info).toHaveBeenCalledWith(message, expect.anything())
  })
})
