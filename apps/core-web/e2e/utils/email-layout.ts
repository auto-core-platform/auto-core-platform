import type { Locator } from '@playwright/test'

export type EmailLayout = {
  /** Alphanumeric runs that the browser split across two baselines, e.g. `grok-bot` reported as `grok` + `bot`. */
  broken: string[]
  /** Distinct text baselines below the element; more than one means the address wrapped onto a second line. */
  lineCount: number
  text: string | null
  title: string | null
  scrollWidth: number
  clientWidth: number
  /** True when the address is cut off, here or in a child box. */
  clipped: boolean
  /** `title` attributes reachable on the element and its subtree — what makes a cut-off address readable again. */
  titles: (string | null)[]
}

/**
 * Measures how an e-mail renders: distinct text baselines under the element, plus the tokens the browser split
 * across two of them. Measure the element that holds the text itself — an icon in the same box adds a baseline.
 */
export async function emailLayout(email: Locator): Promise<EmailLayout> {
  return email.evaluate((node) => {
    // Overflow hidden reports the full line and the clipped fragment on the same baseline. A wrap is a second baseline.
    // A box and the text inside it can sit a pixel apart, so tops within one third of a line count as the same line.
    const lineTops = (range: Range) => {
      const tops = [...new Set([...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map((r) => Math.round(r.top)))].sort(
        (a, b) => a - b,
      )
      return tops.reduce((lines, top, index) => lines + (index && top - tops[index - 1] > 6 ? 1 : 0), tops.length ? 1 : 0)
    }
    const broken: string[] = []
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let current = walker.nextNode()
    while (current) {
      const text = current.textContent ?? ''
      for (const match of text.matchAll(/[A-Za-z0-9]+/g)) {
        const range = document.createRange()
        const start = match.index ?? 0
        range.setStart(current, start)
        range.setEnd(current, start + match[0].length)
        if (lineTops(range) > 1) broken.push(match[0])
      }
      current = walker.nextNode()
    }
    const whole = document.createRange()
    whole.selectNodeContents(node)
    const boxes = [node, ...node.querySelectorAll<HTMLElement>('*')]
    return {
      broken,
      lineCount: lineTops(whole),
      text: node.textContent,
      title: node.getAttribute('title'),
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
      clipped: boxes.some(
        (box) => box.scrollWidth > box.clientWidth + 1 && /(hidden|clip)/.test(getComputedStyle(box).overflowX),
      ),
      titles: [node, ...node.querySelectorAll<HTMLElement>('[title]')].map((box) => box.getAttribute('title')),
    }
  })
}
