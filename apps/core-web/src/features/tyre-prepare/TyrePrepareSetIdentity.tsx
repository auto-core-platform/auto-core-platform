import type { TyrePrepareItem } from '@/api/tyre-prepare'

/** "TS-000036 · 205/55 R16": what to compare with the tyres in the rack. Mixed fitment names both sizes. */
export function TyrePrepareSetIdentity({ item }: { item: Pick<TyrePrepareItem, 'setNumber' | 'sizes'> }) {
  return (
    <span className="block font-medium" data-testid="prepare-set-identity">
      <span className="whitespace-nowrap">{item.setNumber}</span>
      {item.sizes.map((size, index) => (
        <span key={size}>
          {index === 0 ? ' · ' : ' / '}
          <span className="whitespace-nowrap">{size}</span>
        </span>
      ))}
    </span>
  )
}
