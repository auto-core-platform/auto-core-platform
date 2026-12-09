import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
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
})
