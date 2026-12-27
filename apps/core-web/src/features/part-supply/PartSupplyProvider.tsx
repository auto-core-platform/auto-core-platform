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
  children,
}: {
  kind: PartSupplyKind
  orderId: string
  /** When the car is promised to the customer; sales orders have no such date. */
  promisedAt?: string | null
  children: ReactNode
}) {
  const { data, isError, refetch } = usePartSupply(kind, orderId)
  // The texts are workshop texts; the sales order page does not load that namespace itself.
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])
  const value = useMemo(
    () => ({
      lines: new Map((data?.lines ?? []).map((line) => [line.lineId, markAfterPromised(line, promisedAt)])),
      isError,
      retry: () => void refetch(),
    }),
    [data, promisedAt, isError, refetch],
  )
  return <PartSupplyContext.Provider value={value}>{children}</PartSupplyContext.Provider>
}
