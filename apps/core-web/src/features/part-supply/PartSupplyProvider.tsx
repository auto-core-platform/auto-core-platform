import { useEffect, useMemo, type ReactNode } from 'react'
import { usePartSupply, type PartSupplyKind } from '@/api/part-supply'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PartSupplyContext } from './part-supply-context'

/** Loads the supply of an order once; its lines and header read it from the context. */
export function PartSupplyProvider({ kind, orderId, children }: { kind: PartSupplyKind; orderId: string; children: ReactNode }) {
  const { data, isError, refetch } = usePartSupply(kind, orderId)
  // The texts are workshop texts; the sales order page does not load that namespace itself.
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])
  const value = useMemo(
    () => ({
      lines: new Map((data?.lines ?? []).map((line) => [line.lineId, line])),
      isError,
      retry: () => void refetch(),
    }),
    [data, isError, refetch],
  )
  return <PartSupplyContext.Provider value={value}>{children}</PartSupplyContext.Provider>
}
