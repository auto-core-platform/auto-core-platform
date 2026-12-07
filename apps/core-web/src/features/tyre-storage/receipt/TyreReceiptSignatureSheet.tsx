import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckInSignaturePad, type CheckInSignaturePadHandle } from '@/features/workshop/check-in/CheckInSignaturePad'

type Props = {
  open: boolean
  onClose: () => void
  onSubmit: (input: { signerName: string; png: Blob }) => Promise<void>
}

/** Optional customer signature: name and PNG only. The acknowledgement is the one the PDF prints (`pdf:tyreReceipt.l4Acknowledgement`), so both always match. */
export function TyreReceiptSignatureSheet({ open, onClose, onSubmit }: Props) {
  const { t } = useTranslation(['inventory', 'common', 'pdf'])
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    const signerName = name.trim()
    if (!signerName) return setError(t('inventory:tyreStorage.receipt.nameRequired'))
    const png = await padRef.current?.toPngBlob()
    if (!png) return setError(t('inventory:tyreStorage.receipt.inkRequired'))
    setError(null)
    setSaving(true)
    try {
      await onSubmit({ signerName, png })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent fullScreenOnPhone className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl" data-testid="tyre-receipt-sheet">
        <DialogHeader>
          <DialogTitle>{t('inventory:tyreStorage.receipt.sheetTitle')}</DialogTitle>
        </DialogHeader>
        <CheckInSignaturePad
          readOnly={false}
          intro={
            <>
              <h3 className="text-lg font-medium">{t('inventory:tyreStorage.receipt.title')}</h3>
              <p className="mt-3 text-sm" data-testid="signature-legal-text">
                {t('pdf:tyreReceipt.l4Acknowledgement')}
              </p>
            </>
          }
          signedByName={name}
          onSignedByNameChange={setName}
          acknowledged
          onAcknowledgedChange={() => undefined}
          padRef={padRef}
        />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" className="min-h-11" disabled={saving} onClick={() => void submit()} data-testid="tyre-receipt-sign-save">
            {t('inventory:tyreStorage.receipt.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
