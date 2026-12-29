import { useEffect, useMemo, useRef } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import { downscaleCheckInPhoto } from './check-in-photo-downscale'

/** Matches `CHECK_IN_MAX_ADDENDUM_PHOTOS` in the API. */
const MAX_PHOTOS = 5

type Props = {
  photos: File[]
  onChange: (update: (photos: File[]) => File[]) => void
}

export function CheckInAddendumPhotos({ photos, onChange }: Props) {
  const { t } = useTranslation('workshop')
  const inputRef = useRef<HTMLInputElement>(null)
  const previews = useMemo(() => photos.map((photo) => URL.createObjectURL(photo)), [photos])
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

  const add = async (files: File[]) => {
    const shrunk = await Promise.all(files.map(downscaleCheckInPhoto))
    onChange((current) => [...current, ...shrunk].slice(0, MAX_PHOTOS))
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {previews.map((url, index) => (
        <div key={url} className="relative">
          <img src={url} alt={t('checkIn.addendum.photoAlt', { number: index + 1 })} className="h-20 w-20 rounded-md border object-cover" />
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="secondary"
            size="icon"
            className="absolute -right-2 -top-2 h-11 w-11"
            aria-label={t('checkIn.addendum.removePhoto', { number: index + 1 })}
            onClick={() => onChange((current) => current.filter((_, position) => position !== index))}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      ))}
      {photos.length < MAX_PHOTOS && (
        <Button data-action-exempt="ui-state" type="button" variant="outline" className="min-h-11" onClick={() => inputRef.current?.click()}>
          <ImagePlus className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('checkIn.addendum.addPhoto')}
        </Button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="check-in-addendum-photo-input"
        onChange={(event) => {
          void add(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
    </div>
  )
}
