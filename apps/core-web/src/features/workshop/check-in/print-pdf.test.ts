import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { triggerBlobDownload } from '@/lib/download'

import { printPdf } from './print-pdf'

vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
const load = () => Promise.resolve(blob)

function pointer(coarse: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }))
}

const frame = () => document.querySelector<HTMLIFrameElement>('#print-pdf-frame')

describe('printPdf (AUT-3907)', () => {
  beforeEach(() => {
    vi.mocked(triggerBlobDownload).mockClear()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:protocol', revokeObjectURL: vi.fn() }))
  })

  afterEach(() => {
    frame()?.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('WHEN a desktop prints THEN one hidden frame holds the PDF and opens the print dialog', async () => {
    pointer(false)

    await printPdf(load, 'protocol.pdf')
    await printPdf(load, 'protocol.pdf')

    expect(document.querySelectorAll('#print-pdf-frame')).toHaveLength(1)
    const print = vi.fn()
    Object.defineProperty(frame()!, 'contentWindow', { value: { focus: vi.fn(), print } })
    frame()!.onload!(new Event('load'))
    expect(print).toHaveBeenCalledTimes(1)
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('WHEN the browser refuses to print the frame THEN the file is downloaded', async () => {
    pointer(false)

    await printPdf(load, 'protocol.pdf')
    Object.defineProperty(frame()!, 'contentWindow', { value: null })
    frame()!.onload!(new Event('load'))

    expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'protocol.pdf')
  })

  it('WHEN a touch device prints THEN the PDF opens in a tab', async () => {
    pointer(true)
    const tab = { location: { href: '' }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)

    await printPdf(load, 'protocol.pdf')

    expect(tab.location.href).toBe('blob:protocol')
    expect(frame()).toBeNull()
  })

  it('WHEN the tab is blocked THEN the file is downloaded', async () => {
    pointer(true)
    vi.spyOn(window, 'open').mockReturnValue(null)

    await printPdf(load, 'protocol.pdf')

    expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'protocol.pdf')
  })

  it('WHEN loading fails THEN the empty tab is closed and the error reaches the caller', async () => {
    pointer(true)
    const tab = { location: { href: '' }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)

    await expect(printPdf(() => Promise.reject(new Error('offline')), 'protocol.pdf')).rejects.toThrow('offline')

    expect(tab.close).toHaveBeenCalled()
  })
})
