import type { BarcodeDetector as PonyfillDetector, BarcodeFormat as PonyfillFormat } from 'barcode-detector/ponyfill'

type NativeDetectorCtor = {
  new (options: { formats: string[] }): QrDetector
  getSupportedFormats: () => Promise<string[]>
}

export type QrDetector = {
  detect: (source: HTMLVideoElement | ImageBitmap) => Promise<{ rawValue: string }[]>
}

/**
 * Native `BarcodeDetector` when the browser supports QR codes, otherwise the zxing-wasm ponyfill
 * (iOS Safari). The default format is the QR code; the VIN scan asks for barcodes too. Both the ponyfill and its `.wasm` load only here, from our own origin.
 */
export async function loadQrDetector(formats: string[] = ['qr_code']): Promise<QrDetector> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector
  if (Native) {
    const supported = await Native.getSupportedFormats()
    if (formats.every((format) => supported.includes(format))) return new Native({ formats })
  }
  const [{ BarcodeDetector: Ponyfill, setZXingModuleOverrides }, wasm] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  const wasmUrl = wasm.default
  setZXingModuleOverrides({
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  })
  const detector: PonyfillDetector = new Ponyfill({ formats: formats as PonyfillFormat[] })
  return detector
}
