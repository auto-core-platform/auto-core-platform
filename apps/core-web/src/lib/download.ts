export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = window.URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  } finally {
    window.setTimeout(() => {
      window.URL.revokeObjectURL(url)
    }, 0)
  }
}

/** Shows a fetched file in a new tab. */
export function openBlobInNewTab(blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener'
  link.click()
  // The new tab needs a moment to read the file before the address is released.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
