import { expect, type Locator } from '@playwright/test'

/** The bytes the preview frame shows: it must point at an object URL holding a PDF. */
export async function framedPdf(frame: Locator): Promise<string> {
  await expect(frame).toHaveAttribute('src', /^blob:/)
  const { type, text } = await frame.evaluate(async (element) => {
    const blob = await (await fetch((element as HTMLIFrameElement).src)).blob()
    return { type: blob.type, text: await blob.text() }
  })
  expect(type).toBe('application/pdf')
  return text
}
