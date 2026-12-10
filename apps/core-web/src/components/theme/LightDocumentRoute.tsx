import type { ReactNode } from 'react'
import { useForceLightTheme } from '@/hooks/useForceLightTheme'

const DOCUMENT_ID = 'print-document'

/** A4 with a 12mm margin; in print only the document stays visible (no sidebar, header or user). */
const LIGHT_DOCUMENT_PRINT_CSS = `
@page { size: A4; margin: 12mm; }
@media print {
  body * { visibility: hidden; }
  #${DOCUMENT_ID}, #${DOCUMENT_ID} * { visibility: visible; }
  #${DOCUMENT_ID} { position: absolute; inset: 0 0 auto 0; width: 100%; background: Canvas; color: CanvasText; }
}
`

/** Route wrapper for print views and documents: they stay light while the app is dark, and print without the app shell. */
export function LightDocumentRoute({ children }: { children: ReactNode }) {
  useForceLightTheme()
  return (
    <>
      <style>{LIGHT_DOCUMENT_PRINT_CSS}</style>
      <div id={DOCUMENT_ID}>{children}</div>
    </>
  )
}
