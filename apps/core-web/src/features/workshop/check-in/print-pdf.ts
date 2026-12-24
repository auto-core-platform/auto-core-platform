import { triggerBlobDownload } from '@/lib/download'

/** Long enough that an open print dialog still has its document. */
const RELEASE_MS = 5 * 60_000

const FRAME_ID = 'print-pdf-frame'

function printInHiddenFrame(url: string, onFailed: () => void): void {
  document.getElementById(FRAME_ID)?.remove()
  const frame = document.createElement('iframe')
  frame.id = FRAME_ID
  frame.title = 'print'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0'
  frame.onload = () => {
    try {
      frame.contentWindow!.focus()
      frame.contentWindow!.print()
    } catch {
      onFailed()
    }
  }
  frame.src = url
  document.body.appendChild(frame)
}

/**
 * One click to the print dialog. Touch devices cannot print an embedded PDF, so they get the file in a new tab,
 * opened before the download so the popup blocker accepts it.
 */
export async function printPdf(load: () => Promise<Blob>, fileName: string): Promise<void> {
  const touch = window.matchMedia('(pointer: coarse)').matches
  const tab = touch ? window.open('', '_blank') : null
  let blob: Blob
  try {
    blob = await load()
  } catch (error) {
    tab?.close()
    throw error
  }
  const download = () => triggerBlobDownload(blob, fileName)
  if (touch && !tab) {
    download()
    return
  }
  const url = URL.createObjectURL(blob)
  window.setTimeout(() => URL.revokeObjectURL(url), RELEASE_MS)
  if (tab) tab.location.href = url
  else printInHiddenFrame(url, download)
}
