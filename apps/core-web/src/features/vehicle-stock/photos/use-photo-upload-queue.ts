import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { uploadVehiclePhoto, useInvalidateVehiclePhotos, type VehicleMediaDto } from '@/api/vehicle-stock-photos'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'

/** Same limit as the API (`VEHICLE_MEDIA_MAX_UPLOAD_BYTES`). */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024

export type PhotoUpload = {
  key: string
  name: string
  state: 'waiting' | 'uploading' | 'done' | 'failed'
  reason?: string
}

/** Uploads one file after the other, so one failing photo never stops the rest. */
export function usePhotoUploadQueue(vehicleId: string, onUploaded?: (photo: VehicleMediaDto) => void) {
  const { t } = useTranslation('vehicleStock')
  const invalidate = useInvalidateVehiclePhotos(vehicleId)
  const [uploads, setUploads] = useState<PhotoUpload[]>([])
  const chain = useRef(Promise.resolve())
  const onUploadedRef = useRef(onUploaded)
  useEffect(() => {
    onUploadedRef.current = onUploaded
  }, [onUploaded])

  const patch = useCallback((key: string, next: Partial<PhotoUpload>) => {
    setUploads((current) => current.map((row) => (row.key === key ? { ...row, ...next } : row)))
  }, [])

  const uploadOne = async (key: string, file: File) => {
    patch(key, { state: 'uploading' })
    try {
      if (file.size > MAX_PHOTO_BYTES) {
        patch(key, { state: 'failed', reason: t('vehiclePhotos.tooLarge') })
        return
      }
      const photo = await uploadVehiclePhoto(vehicleId, file)
      await invalidate()
      onUploadedRef.current?.(photo)
      patch(key, { state: 'done' })
    } catch (error) {
      patch(key, { state: 'failed', reason: getErrorMessage(error, t('vehiclePhotos.uploadFailed')) })
    }
  }

  const addFiles = (files: File[]) => {
    const added = files.map((file) => ({ key: generateId(), file }))
    setUploads((current) => [
      ...current.filter((row) => row.state !== 'done'),
      ...added.map(({ key, file }) => ({ key, name: file.name, state: 'waiting' as const })),
    ])
    for (const { key, file } of added) {
      chain.current = chain.current.then(() => uploadOne(key, file))
    }
  }

  return { uploads, addFiles }
}
