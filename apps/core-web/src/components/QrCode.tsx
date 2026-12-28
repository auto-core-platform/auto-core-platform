import { useMemo } from 'react'
import QRCode from 'qrcode'

import { cn } from '@/lib/utils'

/** One `M x y h1 v1 h-1 z` square per dark module, in a viewBox with a quiet zone. */
function modulesPath(text: string, quietZone: number): { path: string; size: number } {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const count = modules.size
  let path = ''
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) path += `M${col + quietZone} ${row + quietZone}h1v1h-1z`
    }
  }
  return { path, size: count + quietZone * 2 }
}

type QrCodeProps = {
  value: string
  label: string
  className?: string
  /** White modules around the code. The QR standard asks for 4. */
  quietZone?: number
}

/** QR code as a vector, black on white in both themes so that scanners read it. */
export function QrCode({ value, label, className, quietZone = 4 }: QrCodeProps) {
  const { path, size } = useMemo(() => modulesPath(value, quietZone), [value, quietZone])

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={cn('shrink-0', className)}
      data-qr-value={value}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}
