import { triggerBlobDownload } from '@/lib/download'

const REVOKE_AFTER_MS = 60_000

/**
 * Shows a protected document in a new tab. The tab opens before the bytes are loaded, because browsers block a tab
 * opened after an await; when it is blocked anyway the document is downloaded.
 */
export async function openDocumentInNewTab(
  load: () => Promise<Blob>,
  /** A function when the name depends on what was loaded, such as its file type. */
  fileName: string | ((blob: Blob) => string),
): Promise<void> {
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
    triggerBlobDownload(blob, typeof fileName === 'function' ? fileName(blob) : fileName)
    return
  }
  const url = URL.createObjectURL(blob)
  tab.location.href = url
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
}
