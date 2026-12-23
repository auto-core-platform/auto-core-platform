import { afterEach, describe, expect, it, vi } from 'vitest'

import { triggerBlobDownload } from '@/lib/download'
import { openDocumentInNewTab } from './open-document'

vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const blob = new Blob(['%PDF-'])
const tab = () => ({ opener: {} as unknown, location: { href: '' }, close: vi.fn() })

describe('openDocumentInNewTab', () => {
  afterEach(() => vi.restoreAllMocks())

  it('WHEN the tab opens THEN it shows the loaded document without an opener', async () => {
    const opened = tab()
    vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window)
    URL.createObjectURL = vi.fn(() => 'blob:doc')
    URL.revokeObjectURL = vi.fn()
    await openDocumentInNewTab(async () => blob, 'a.pdf')
    expect(opened.location.href).toBe('blob:doc')
    expect(opened.opener).toBeNull()
  })

  it('WHEN the browser blocks the tab THEN the document is downloaded', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    await openDocumentInNewTab(async () => blob, 'a.pdf')
    expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'a.pdf')
  })

  it('WHEN loading fails THEN the empty tab closes and the error is passed on', async () => {
    const opened = tab()
    vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window)
    await expect(openDocumentInNewTab(async () => Promise.reject(new Error('nope')), 'a.pdf')).rejects.toThrow('nope')
    expect(opened.close).toHaveBeenCalled()
  })
})
