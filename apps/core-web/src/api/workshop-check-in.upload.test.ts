import { expect, it, vi } from 'vitest'
import { uploadWorkshopCheckInMedia } from './workshop-check-in'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', () => ({ fetchWithAuth }))

it('does not wait for an answer to an upload without limit', async () => {
  fetchWithAuth.mockResolvedValue(new Response(JSON.stringify({ id: 'photo-1' }), { status: 201 }))
  await uploadWorkshopCheckInMedia('order-1', { file: new File(['x'], 'a.jpg'), clientUploadId: 'photo-1', expectedRevision: 1 })

  expect(fetchWithAuth).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method: 'POST', timeoutMs: 180_000 }))
})
