import { ImageOff } from 'lucide-react'
import { useVehiclePhotoThumbnail } from '@/api/vehicle-stock-photos'
import { cn } from '@/lib/utils'

export function PhotoThumbnail({
  vehicleId,
  photoId,
  alt,
  className,
}: {
  vehicleId: string
  photoId: string
  alt: string
  className?: string
}) {
  const { data, isError } = useVehiclePhotoThumbnail(vehicleId, photoId)
  const box = cn('shrink-0 rounded bg-muted object-cover', className)
  if (data) {
    return <img src={data} alt={alt} className={box} />
  }
  return (
    <span role="img" aria-label={alt} className={cn(box, 'flex items-center justify-center')}>
      {isError ? <ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
    </span>
  )
}
