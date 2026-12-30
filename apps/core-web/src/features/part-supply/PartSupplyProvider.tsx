import { useEffect, useMemo, type ReactNode } from 'react'
import { usePartSupply, type PartSupplyKind } from '@/api/part-supply'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { markAfterPromised } from './mark-after-promised'
import { PartSupplyContext } from './part-supply-context'

/** Loads the supply of an order once; its lines and header read it from the context. */
export function PartSupplyProvider({
  kind,
  orderId,
  promisedAt = null,
  revision,
  children,
}: {
  kind: PartSupplyKind
  orderId: string
  /** When the car is promised to the customer; sales orders have no such date. */
  promisedAt?: string | null
  /** Changes with the open part lines of the order, so that what is missing is read again. */
  revision?: string
  children: ReactNode
}) {
  const { data, isError, isPlaceholderData, refetch } = usePartSupply(kind, orderId, revision)
  // The texts are workshop texts; the sales order page does not load that namespace itself.
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])
  // What is missing and where it stands, only as long as it is known to be up to date.
  const current = isError || isPlaceholderData ? undefined : data
  const value = useMemo(
    () => ({
      lines: new Map((data?.lines ?? []).map((line) => [line.lineId, markAfterPromised(line, promisedAt)])),
      missingLineIds: current ? new Set(current.missingLineIds) : null,
      stock: new Map((current?.stock ?? []).map((line) => [line.lineId, line])),
      isError,
      retry: () => void refetch(),
    }),
    [data, current, promisedAt, isError, refetch],
  )
  return <PartSupplyContext.Provider value={value}>{children}</PartSupplyContext.Provider>
}
