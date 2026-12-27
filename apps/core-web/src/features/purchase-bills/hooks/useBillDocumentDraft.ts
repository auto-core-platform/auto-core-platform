import { useState } from 'react'

/** The original document chosen on the bill form and not uploaded yet. */
export function useBillDocumentDraft() {
  const [documentFiles, setDocumentFiles] = useState<File[]>([])
  // Photos being shrunk or a file being uploaded: neither creating nor posting may run past them.
  const [documentBusy, setDocumentBusy] = useState(false)
  return { documentFiles, setDocumentFiles, documentBusy, setDocumentBusy }
}
