import { createPortal } from 'react-dom'
import { code128Bars } from '@/lib/code128'

export type StockLabel = {
  /** Encoded in the barcode and printed as text: the SKU of a part, the code of a storage bin. */
  code: string
  name: string
  /** Storage bin of a part; a bin label has none. */
  binCode?: string
}

// Same page as the tyre storage tag (AUT-2109): A6 in millimetres, one label per page.
// The sheet is a direct child of <body>, so hiding its siblings removes the app shell and the dialog.
const PRINT_STYLES = `
  @media print {
    @page { size: 105mm 148mm; margin: 0; }
    html, body { margin: 0; padding: 0; min-height: 0; background: white; }
    body > *:not(.stock-label-sheet) { display: none !important; }
    .stock-label-sheet { display: block !important; width: 105mm; }
    .stock-label {
      display: flex;
      flex-direction: column;
      gap: 4mm;
      width: 105mm;
      height: 148mm;
      padding: 6mm;
      box-sizing: border-box;
      overflow: hidden;
      background: white;
      color: black;
      break-after: page;
    }
    .stock-label:last-child { break-after: auto; }
    .stock-label > * { flex-shrink: 0; }
    .stock-label p { line-height: 1.2; overflow-wrap: anywhere; }
    /* A very long name is shortened, so it never pushes the barcode off the page. */
    .stock-label .stock-label-name {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 4;
      overflow: hidden;
    }
    .stock-label svg { width: 93mm; height: 30mm; }
  }
  .stock-label-sheet { display: none; }
`

function Barcode({ code }: { code: string }) {
  const encoded = code128Bars(code)
  if (!encoded) return null
  return (
    <svg
      data-testid="stock-label-barcode"
      data-code={code}
      viewBox={`0 0 ${encoded.width} 1`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
    >
      {encoded.bars.map(([x, width]) => (
        <rect key={x} x={x} y={0} width={width} height={1} fill="#000" />
      ))}
    </svg>
  )
}

/** `copies` identical labels, rendered only for print. */
export function StockLabelSheet({ label, copies }: { label: StockLabel; copies: number }) {
  return createPortal(
    <div className="stock-label-sheet" data-testid="stock-label-sheet">
      <style>{PRINT_STYLES}</style>
      {Array.from({ length: copies }, (_, index) => (
        <div key={index} className="stock-label">
          <p className="font-mono text-2xl font-bold">{label.code}</p>
          <p className="stock-label-name text-lg font-semibold">{label.name}</p>
          {label.binCode ? <p className="font-mono text-xl">{label.binCode}</p> : null}
          <Barcode code={label.code} />
        </div>
      ))}
    </div>,
    document.body,
  )
}
