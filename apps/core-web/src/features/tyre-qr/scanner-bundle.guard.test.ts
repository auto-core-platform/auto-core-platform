// @vitest-environment node
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob<string>('../../**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
})

const production = Object.entries(sources).filter(
  ([path]) => !/\.(test|spec)\.|\.guard\.test\./.test(path),
)

function importsOf(pattern: RegExp) {
  return production.filter(([, source]) => pattern.test(source)).map(([path]) => path.split('/').pop())
}

describe('QR scanner bundle guard (AUT-1136)', () => {
  it('keeps barcode-detector and zxing-wasm out of the main bundle: only load-qr-detector, only dynamically', () => {
    const runtimeImporters = importsOf(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;\n]*from\s+['"](?:barcode-detector|zxing-wasm)/)
    expect(runtimeImporters).toEqual([])

    const dynamicImporters = importsOf(/import\(\s*['"](?:barcode-detector|zxing-wasm)/)
    expect(dynamicImporters).toEqual(['load-qr-detector.ts'])
  })

  it('loads the scanner sheet only through a lazy import', () => {
    const staticImporters = importsOf(/(?:^|\n)\s*import\s+[^;\n]*from\s+['"][^'"]*TyreLabelScannerSheet['"]/)
    expect(staticImporters).toEqual([])
    expect(importsOf(/lazy\(\s*\(\)\s*=>\s*import\(\s*['"]\.\/TyreLabelScannerSheet['"]/)).toEqual([
      'TyreLabelScanHost.tsx',
    ])
  })

  it('serves the zxing .wasm from our own origin (bundled asset URL, no CDN)', () => {
    const loader = production.find(([path]) => path.endsWith('load-qr-detector.ts'))?.[1] ?? ''
    expect(loader).toContain("zxing-wasm/reader/zxing_reader.wasm?url")
    expect(loader).toContain('locateFile')
    const cdn = production.filter(([, source]) => /jsdelivr|unpkg|cdnjs/.test(source) && /zxing|barcode-detector/.test(source))
    expect(cdn).toEqual([])
  })
})
