/** A stand-in for a server-rendered preview page: an A4-shaped image that shows the given lines. */
export function previewPage(lines: string[], watermark?: string): string {
  const text = lines.map((line, index) => `<text x="40" y="${70 + index * 34}" font-size="22">${line}</text>`).join('')
  const mark = watermark
    ? `<text x="300" y="450" font-size="80" opacity="0.25" text-anchor="middle" transform="rotate(-30 300 450)">${watermark}</text>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="595" height="842" font-family="sans-serif"><rect width="595" height="842" fill="#fff"/>${text}${mark}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
