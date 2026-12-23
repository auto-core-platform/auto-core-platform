// Own module: the listing and the gallery hooks both need these keys.
export const vehicleStockPhotoKeys = {
  all: ['vehicle-stock-photos'] as const,
  list: (vehicleId: string) => [...vehicleStockPhotoKeys.all, vehicleId] as const,
  thumbnail: (vehicleId: string, photoId: string) =>
    [...vehicleStockPhotoKeys.all, 'thumbnail', vehicleId, photoId] as const,
}
