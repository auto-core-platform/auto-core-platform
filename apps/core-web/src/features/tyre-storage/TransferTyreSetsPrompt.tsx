import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useTyreSetsByVehicle, useUpdateTyreSet, type TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { canWriteTyreSet } from '@/features/actions/action-role-predicates'
import { getErrorMessage } from '@/lib/error-utils'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'

export type TyreSetTransfer = { fromId: string; fromName: string; toId: string }

type Props = { vehicleId: string; transfer: TyreSetTransfer | null; onClose: () => void }

function TransferDialog({ sets, transfer, onClose }: { sets: TyreSet[]; transfer: TyreSetTransfer; onClose: () => void }) {
  const { t } = useTranslation('inventory')
  const update = useUpdateTyreSet()
  const [pending, setPending] = useState(false)

  const confirm = async () => {
    setPending(true)
    try {
      for (const set of sets) await update.mutateAsync({ id: set.id, body: { customerId: transfer.toId } })
      toast.success(t('tyreStorage.owner.transferred'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('tyreStorage.owner.transferFailed')))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-md" data-testid="tyre-set-transfer" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('tyreStorage.owner.transferTitle')}</DialogTitle>
        </DialogHeader>
        <p className="text-sm font-medium">{t('tyreStorage.owner.transferHint', { name: transfer.fromName })}</p>
        <ul className="text-sm">
          {sets.map((set) => <li key={set.id}>{set.label}</li>)}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={pending} onClick={onClose}>
            {t('tyreStorage.owner.keep')}
          </Button>
          <form onSubmit={(event) => { event.preventDefault(); void confirm() }}>
            <Button type="submit" className="min-h-11 w-full" disabled={pending}>{t('tyreStorage.owner.transfer')}</Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TransferForVehicle({ vehicleId, transfer, onClose }: Props & { transfer: TyreSetTransfer }) {
  const sets = useTyreSetsByVehicle(vehicleId).data?.data ?? []
  const stored = sets.filter((set) => set.status === 'IN_STORAGE' && set.customerId === transfer.fromId)
  return stored.length > 0 ? <TransferDialog sets={stored} transfer={transfer} onClose={onClose} /> : null
}

/** After a Halterwechsel: offers to move the previous holder's stored wheels to the new one (AUT-4161). */
export function TransferTyreSetsPrompt({ vehicleId, transfer, onClose }: Props) {
  const access = useAccess()
  if (!transfer || !canWriteTyreSet(access)) return null
  return (
    <LazyNamespaceContentGate namespaces={['inventory']}>
      <TransferForVehicle vehicleId={vehicleId} transfer={transfer} onClose={onClose} />
    </LazyNamespaceContentGate>
  )
}
