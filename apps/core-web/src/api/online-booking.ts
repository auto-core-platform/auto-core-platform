import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'
import { authSessionKeys } from './auth-session'
import { i18n } from '@/lib/i18n'

export type OnlineBookingSettings = components['schemas']['OnlineBookingSettingsResponseDto']
export type UpdateOnlineBookingSettingsPayload = components['schemas']['UpdateOnlineBookingSettingsDto']
export type AppointmentType = components['schemas']['WorkshopAppointmentTypeResponseDto']
export type CreateAppointmentTypePayload = components['schemas']['CreateWorkshopAppointmentTypeDto']
export type UpdateAppointmentTypePayload = components['schemas']['UpdateWorkshopAppointmentTypeDto']

export const onlineBookingKeys = {
  all: ['online-booking'] as const,
  settings: () => [...onlineBookingKeys.all, 'settings'] as const,
  types: () => [...onlineBookingKeys.all, 'appointment-types'] as const,
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

export function useOnlineBookingSettings(options?: { enabled?: boolean }) {
  return useQuery<OnlineBookingSettings>({
    queryKey: onlineBookingKeys.settings(),
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<OnlineBookingSettings>(
        '/api/online-booking/settings',
        i18n.t('settings:onlineBooking.loadFailed'),
        { signal },
      ),
  })
}

export function useUpdateOnlineBookingSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'settings', 'update'],
    mutationFn: (payload: UpdateOnlineBookingSettingsPayload) =>
      fetchJsonWithAuth<OnlineBookingSettings>(
        '/api/online-booking/settings',
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.all })
      void queryClient.invalidateQueries({ queryKey: authSessionKeys.all })
    },
  })
}

export function useAppointmentTypes(options?: { enabled?: boolean }) {
  return useQuery<AppointmentType[]>({
    queryKey: onlineBookingKeys.types(),
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<AppointmentType[]>(
        '/api/online-booking/appointment-types',
        i18n.t('settings:onlineBooking.loadFailed'),
        { signal },
      ),
  })
}

export function useCreateAppointmentType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'type', 'create'],
    mutationFn: (payload: CreateAppointmentTypePayload) =>
      fetchJsonWithAuth<AppointmentType>(
        '/api/online-booking/appointment-types',
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.types() })
    },
  })
}

export function useUpdateAppointmentType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'type', 'update'],
    mutationFn: ({ id, data }: { id: string; data: UpdateAppointmentTypePayload }) =>
      fetchJsonWithAuth<AppointmentType>(
        `/api/online-booking/appointment-types/${id}`,
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(data) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.types() })
    },
  })
}
