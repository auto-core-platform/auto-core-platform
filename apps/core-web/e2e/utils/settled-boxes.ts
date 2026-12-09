import type { Locator, Page } from '@playwright/test'

export type SettledBox = { x: number; y: number; width: number; height: number }

/**
 * Reads the boxes of several elements in one animation frame, once none of them has moved for
 * `stableFrames` consecutive frames. Use it to compare positions on a page that is still loading:
 * separate boundingBox() calls can read one element before and another after a section above them
 * changed height.
 */
export async function settledBoxes<K extends string>(
  page: Page,
  locators: Record<K, Locator>,
  { stableFrames = 5, maxFrames = 300 }: { stableFrames?: number; maxFrames?: number } = {},
): Promise<Record<K, SettledBox>> {
  const names = Object.keys(locators) as K[]
  const handles = await Promise.all(names.map((name) => locators[name].elementHandle()))
  const boxes = await page.evaluate(
    async ({ elements, stableFrames, maxFrames }) => {
      const read = () =>
        elements.map((element) => {
          if (!element.isConnected) throw new Error('settledBoxes: an element was removed while measuring')
          const r = element.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height }
        })
      let last = ''
      let stable = 0
      for (let frame = 0; frame < maxFrames && stable < stableFrames; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const current = JSON.stringify(read())
        stable = current === last ? stable + 1 : 0
        last = current
      }
      return read()
    },
    { elements: handles, stableFrames, maxFrames },
  )
  await Promise.all(handles.map((handle) => handle.dispose()))
  return Object.fromEntries(names.map((name, index) => [name, boxes[index]])) as Record<K, SettledBox>
}
