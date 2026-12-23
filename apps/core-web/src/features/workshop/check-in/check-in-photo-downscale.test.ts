// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { downscaleCheckInPhoto } from './check-in-photo-downscale'

const original = new File(['raw'], 'IMG_1.JPG', { type: 'image/jpeg' })

function stubBitmap(width: number, height: number) {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close: vi.fn() })))
}

describe('downscaleCheckInPhoto', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shrinks a 48 MP photo to a 2048 px long edge JPEG', async () => {
    stubBitmap(8064, 6048)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
    const sizes: number[][] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
      sizes.push([this.width, this.height])
      done(new Blob(['small'], { type: 'image/jpeg' }))
    })

    const result = await downscaleCheckInPhoto(original)

    expect(sizes).toEqual([[2048, 1536]])
    expect(result.name).toBe('IMG_1.jpg')
    expect(result.type).toBe('image/jpeg')
  })

  it('leaves a small photo as it is', async () => {
    stubBitmap(1200, 900)
    await expect(downscaleCheckInPhoto(original)).resolves.toBe(original)
  })

  it('hands an unreadable file to the API unchanged', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => Promise.reject(new Error('decode'))))
    await expect(downscaleCheckInPhoto(original)).resolves.toBe(original)
  })
})
