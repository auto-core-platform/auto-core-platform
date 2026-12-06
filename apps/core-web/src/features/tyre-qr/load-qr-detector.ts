import type { BarcodeDetector as PonyfillDetector } from 'barcode-detector/ponyfill'

type NativeDetectorCtor = {
  new (options: { formats: string[] }): QrDetector
  getSupportedFormats: () => Promise<string[]>
}

export type QrDetector = {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>
}

/**
 * Native `BarcodeDetector` when the browser supports QR codes, otherwise the zxing-wasm ponyfill
 * (iOS Safari). Both the ponyfill and its `.wasm` load only here, from our own origin.
 */
export async function loadQrDetector(): Promise<QrDetector> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector
  if (Native) {
    const formats = await Native.getSupportedFormats()
    if (formats.includes('qr_code')) return new Native({ formats: ['qr_code'] })
  }
  const [{ BarcodeDetector: Ponyfill, setZXingModuleOverrides }, wasm] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  const wasmUrl = wasm.default
  setZXingModuleOverrides({
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  })
  const detector: PonyfillDetector = new Ponyfill({ formats: ['qr_code'] })
  return detector
}
