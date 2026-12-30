import type { TFunction } from 'i18next'

/** The API joins the front and the rear value of a set with a staggered fitment with this. */
const AXLE_SEPARATOR = ' · '

type T = TFunction<'inventory'>
type Spec = { brand?: string | null; dimension?: string | null }

function axles(value: string | null | undefined): string[] {
  return value?.split(AXLE_SEPARATOR) ?? []
}

function labelled(front: string, rear: string, t: T): string {
  return [t('tyreStorage.axle.front', { value: front }), t('tyreStorage.axle.rear', { value: rear })].join(AXLE_SEPARATOR)
}

/** A stored brand, model or size; front and rear are named where they differ. */
export function formatAxleValue(value: string | null | undefined, t: T): string {
  const [front, rear] = axles(value)
  return rear ? labelled(front, rear, t) : (value ?? '')
}

/** Brand and size per axle ("VA Conti 205/55 R16 · HA …"), or null when both axles are the same. */
export function axleSpecLine({ brand, dimension }: Spec, t: T): string | null {
  const brands = axles(brand)
  const sizes = axles(dimension)
  if (brands.length < 2 && sizes.length < 2) return null
  const [front, rear] = [0, 1].map((axle) => [brands[axle] ?? brands[0], sizes[axle] ?? sizes[0]].filter(Boolean).join(' '))
  return labelled(front, rear, t)
}
