import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehicleStockKeys } from './vehicle-stock'
import { vehicleStockPhotoKeys } from './vehicle-stock-photo-keys'

export type VehicleListingDto = components['schemas']['VehicleListingDto']
export type PatchVehicleListingDto = components['schemas']['PatchVehicleListingDto']
export type PatchVehicleListingChannelDto =
  components['schemas']['PatchVehicleListingChannelDto']
export type VehicleListingExportValidationResponse =
  components['schemas']['VehicleListingExportValidationResponseDto']
export type VehicleListingExportFieldIssue =
  components['schemas']['VehicleListingExportFieldIssueDto']
export type VehicleListingPriceChange = components['schemas']['VehicleListingPriceChangeDto']
export type VehicleListingPriceWarning =
  components['schemas']['VehicleListingPriceCheckDto']['warnings'][number]

export const vehicleListingKeys = {
  all: ['vehicle-listing'] as const,
  detail: (vehicleId: string) => [...vehicleListingKeys.all, vehicleId] as const,
  validation: (vehicleId: string) =>
    [...vehicleListingKeys.all, vehicleId, 'validation'] as const,
  priceHistory: (vehicleId: string) =>
    [...vehicleListingKeys.all, vehicleId, 'price-history'] as const,
  priceCheck: (vehicleId: string, savedPrice: unknown, price: number) =>
    [...vehicleListingKeys.all, vehicleId, 'price-check', savedPrice, price] as const,
}

function listedPhotoKey(listing: VehicleListingDto | null | undefined): string {
  return (listing?.photos ?? []).map((photo) => photo.media_id).join()
}

async function parseError(response: Response, fallback: string) {
  await throwHttpError(response, fallback)
}

export async function fetchVehicleListing(
  vehicleId: string,
): Promise<VehicleListingDto | null> {
  const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/listing`)
  if (!response.ok) {
    await parseError(response, 'Failed to load marketplace listing')
  }
  // 200 with an empty body means: no listing in the current stock cycle.
  const text = await response.text()
  return text.trim() ? (JSON.parse(text) as VehicleListingDto) : null
}

export function useVehicleListing(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: vehicleListingKeys.detail(vehicleId),
    queryFn: () => fetchVehicleListing(vehicleId),
    enabled: Boolean(vehicleId) && enabled,
  })
}

export function useVehicleListingPriceHistory(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: vehicleListingKeys.priceHistory(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/listing/price-history`)
      if (!response.ok) {
        await parseError(response, 'Failed to load the price history')
      }
      const body = (await response.json()) as components['schemas']['VehicleListingPriceHistoryDto']
      return body.items
    },
    enabled: Boolean(vehicleId) && enabled,
  })
}

/** What has to be confirmed before `price` replaces `savedPrice`. */
export function listingPriceCheckQuery(vehicleId: string, savedPrice: unknown, price: number) {
  return {
    queryKey: vehicleListingKeys.priceCheck(vehicleId, savedPrice, price),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/vehicle-stock/${vehicleId}/listing/price-check?price_gross_eur=${price}`,
      )
      if (!response.ok) {
        await parseError(response, 'Failed to check the price')
      }
      const body = (await response.json()) as components['schemas']['VehicleListingPriceCheckDto']
      return body.warnings
    },
    staleTime: 30_000,
  }
}

export function useVehicleListingValidation(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: vehicleListingKeys.validation(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/vehicle-stock/${vehicleId}/listing/export/validate`,
      )
      if (!response.ok) {
        await parseError(response, 'Failed to validate listing export')
      }
      return response.json() as Promise<VehicleListingExportValidationResponse>
    },
    enabled: Boolean(vehicleId) && enabled,
  })
}

export function useCreateVehicleListing(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleListingKeys.all, 'create'],
    mutationFn: async (payload: components['schemas']['CreateVehicleListingDto']) => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/listing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseError(response, 'Failed to create marketplace listing')
      }
      return response.json() as Promise<VehicleListingDto>
    },
    onSuccess: (data) => {
      queryClient.setQueryData(vehicleListingKeys.detail(vehicleId), data)
      void queryClient.invalidateQueries({ queryKey: vehicleListingKeys.validation(vehicleId) })
    },
  })
}

export function usePatchVehicleListing(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleListingKeys.all, 'patch'],
    mutationFn: async (payload: PatchVehicleListingDto) => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/listing`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseError(response, 'Failed to save marketplace listing')
      }
      return response.json() as Promise<VehicleListingDto>
    },
    onSuccess: (data) => {
      const previous = queryClient.getQueryData<VehicleListingDto>(vehicleListingKeys.detail(vehicleId))
      // The first listing photo is the cover: a new order changes gallery and stock list.
      if (listedPhotoKey(previous) !== listedPhotoKey(data)) {
        void queryClient.invalidateQueries({ queryKey: vehicleStockPhotoKeys.list(vehicleId) })
        void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      }
      queryClient.setQueryData(vehicleListingKeys.detail(vehicleId), data)
      void queryClient.invalidateQueries({ queryKey: vehicleListingKeys.priceHistory(vehicleId) })
      void queryClient.invalidateQueries({ queryKey: vehicleListingKeys.validation(vehicleId) })
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.detail(vehicleId) })
    },
  })
}

export function usePatchVehicleListingChannel(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleListingKeys.all, 'patch-channel'],
    mutationFn: async ({
      platform,
      payload,
    }: {
      platform: string
      payload: PatchVehicleListingChannelDto
    }) => {
      const response = await fetchWithAuth(
        `/api/vehicle-stock/${vehicleId}/listing/channels/${platform}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      if (!response.ok) {
        await parseError(response, 'Failed to update listing channel')
      }
      return response.json() as Promise<VehicleListingDto>
    },
    onSuccess: (data) => {
      queryClient.setQueryData(vehicleListingKeys.detail(vehicleId), data)
      void queryClient.invalidateQueries({ queryKey: vehicleListingKeys.validation(vehicleId) })
    },
  })
}
