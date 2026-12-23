import { triggerBlobDownload } from '@/lib/download'

const REVOKE_AFTER_MS = 60_000

/**
 * Shows a protected document in a new tab. The tab opens before the bytes are loaded, because browsers block a tab
 * opened after an await; when it is blocked anyway the document is downloaded.
 */
export async function openDocumentInNewTab(load: () => Promise<Blob>, fileName: string): Promise<void> {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  let blob: Blob
  try {
    blob = await load()
  } catch (error) {
    tab?.close()
    throw error
  }
  if (!tab) {
    triggerBlobDownload(blob, fileName)
    return
  }
  const url = URL.createObjectURL(blob)
  tab.location.href = url
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
}
