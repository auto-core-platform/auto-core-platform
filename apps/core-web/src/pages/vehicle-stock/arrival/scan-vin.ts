import { loadQrDetector } from '@/features/tyre-qr/load-qr-detector'

const VIN_FORMATS = ['code_39', 'code_128', 'qr_code', 'data_matrix']

/** A VIN label may carry a leading `I` of the barcode standard before the 17 characters. */
export function vinFromBarcode(raw: string): string | null {
  const value = raw.trim().toUpperCase()
  const match = /^I?([A-HJ-NPR-Z0-9]{17})$/.exec(value)
  return match ? match[1] : null
}

/** Reads the VIN barcode from a camera photo; null when none is found. */
export async function scanVin(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const detector = await loadQrDetector(VIN_FORMATS)
    const codes = await detector.detect(bitmap)
    return codes.map((code) => vinFromBarcode(code.rawValue)).find((vin) => vin !== null) ?? null
  } finally {
    bitmap.close()
  }
}
