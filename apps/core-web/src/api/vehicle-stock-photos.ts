import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehicleListingKeys } from './vehicle-listing'
import { vehicleStockKeys } from './vehicle-stock'
import { vehicleStockPhotoKeys } from './vehicle-stock-photo-keys'

export type VehicleMediaDto = components['schemas']['VehicleMediaDto']

function photosUrl(vehicleId: string, suffix = ''): string {
  return `/api/vehicle-stock/${vehicleId}/photos${suffix}`
}

async function photoRequest(url: string, fallback: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) {
    await throwHttpError(response, fallback)
  }
  return response
}

export function useVehicleStockPhotos(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: vehicleStockPhotoKeys.list(vehicleId),
    queryFn: async () => {
      const response = await photoRequest(photosUrl(vehicleId), 'Failed to load vehicle photos')
      return response.json() as Promise<VehicleMediaDto[]>
    },
    enabled: enabled && Boolean(vehicleId),
  })
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** The image route needs the auth headers, so the thumbnail is fetched and shown as a data URL. */
export function useVehiclePhotoThumbnail(vehicleId: string, photoId: string) {
  return useQuery({
    queryKey: vehicleStockPhotoKeys.thumbnail(vehicleId, photoId),
    queryFn: async () => {
      const response = await photoRequest(
        photosUrl(vehicleId, `/${photoId}/content?variant=thumbnail`),
        'Failed to load vehicle photo',
      )
      return readAsDataUrl(await response.blob())
    },
    staleTime: Infinity,
  })
}

/** Reloads gallery, stock list (cover thumbnail) and listing after a change: the API keeps them in step. */
export function useInvalidateVehiclePhotos(vehicleId: string) {
  const queryClient = useQueryClient()
  return () => {
    // A cached listing that nobody shows would open with the old photo order.
    queryClient.removeQueries({ queryKey: vehicleListingKeys.detail(vehicleId), type: 'inactive' })
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: vehicleStockPhotoKeys.list(vehicleId) }),
      queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all }),
      queryClient.invalidateQueries({ queryKey: vehicleListingKeys.detail(vehicleId) }),
    ])
  }
}

export async function uploadVehiclePhoto(vehicleId: string, file: File): Promise<VehicleMediaDto> {
  const body = new FormData()
  body.append('file', file)
  const response = await photoRequest(photosUrl(vehicleId), 'Failed to upload vehicle photo', {
    method: 'POST',
    body,
  })
  return response.json() as Promise<VehicleMediaDto>
}

export function useSetVehiclePhotoCover(vehicleId: string) {
  const invalidate = useInvalidateVehiclePhotos(vehicleId)
  return useMutation({
    mutationKey: [...vehicleStockPhotoKeys.all, 'cover'],
    mutationFn: async (photoId: string) => {
      await photoRequest(photosUrl(vehicleId, `/${photoId}/set-cover`), 'Failed to set cover photo', {
        method: 'POST',
      })
    },
    onSettled: invalidate,
  })
}

export function useReorderVehiclePhotos(vehicleId: string) {
  const invalidate = useInvalidateVehiclePhotos(vehicleId)
  return useMutation({
    mutationKey: [...vehicleStockPhotoKeys.all, 'reorder'],
    mutationFn: async (mediaIds: string[]) => {
      await photoRequest(photosUrl(vehicleId, '/reorder'), 'Failed to sort photos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaIds }),
      })
    },
    onSettled: invalidate,
  })
}

export function useDeleteVehiclePhoto(vehicleId: string) {
  const invalidate = useInvalidateVehiclePhotos(vehicleId)
  return useMutation({
    mutationKey: [...vehicleStockPhotoKeys.all, 'delete'],
    mutationFn: async (photoId: string) => {
      await photoRequest(photosUrl(vehicleId, `/${photoId}`), 'Failed to delete photo', {
        method: 'DELETE',
      })
    },
    onSettled: invalidate,
  })
}
