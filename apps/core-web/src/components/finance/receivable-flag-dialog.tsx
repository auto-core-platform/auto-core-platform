import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReceivableRow } from '@/api/receivables'
import type { ReceivableFlagInput } from '@/api/receivable-flag'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RECEIVABLE_FLAG_KINDS, type ReceivableFlagKind } from '@/lib/receivables-filter'

type Props = {
  row: ReceivableRow
  isSaving: boolean
  /** Saving would replace a dunning block for another reason: ask first. */
  blockExists: boolean
  onSave: (input: ReceivableFlagInput) => void
  onClear: () => void
  onClose: () => void
}

export function ReceivableFlagDialog({ row, isSaving, blockExists, onSave, onClear, onClose }: Props) {
  const { t } = useTranslation('finance')
  const [kind, setKind] = useState<ReceivableFlagKind>(row.flag?.kind ?? 'COMPLAINT')
  const [note, setNote] = useState(row.flag?.note ?? '')
  const [until, setUntil] = useState(row.flag?.until ?? '')
  const [invalid, setInvalid] = useState(false)

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('receivables.flag.title')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-3'>
          <p className='text-sm text-muted-foreground'>
            {row.invoiceNumber ?? t('receivables.draftNumber')} · {row.customerName}
          </p>
          <div className='space-y-1'>
            <Label htmlFor='receivable-flag-kind'>{t('receivables.flag.kind')}</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as ReceivableFlagKind)}>
              <SelectTrigger id='receivable-flag-kind' className='min-h-11 w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RECEIVABLE_FLAG_KINDS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`receivables.flag.kinds.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1'>
            <Label htmlFor='receivable-flag-note'>{t('receivables.flag.note')}</Label>
            <Textarea id='receivable-flag-note' maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='receivable-flag-until'>{t('receivables.flag.until')}</Label>
            <DateField id='receivable-flag-until' value={until} onChange={setUntil} onInvalidChange={setInvalid} />
          </div>
          {blockExists ? (
            <p role='alert' className='text-sm text-destructive'>
              {t('receivables.flag.blockExists')}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          {row.flag ? (
            <Button
              type='button'
              variant='outline'
              className='min-h-11'
              data-action-id={ENTITY_ACTION_IDS.receivableClearFlag}
              disabled={isSaving}
              onClick={onClear}
            >
              {t('receivables.flag.clear')}
            </Button>
          ) : null}
          <Button
            type='button'
            className='min-h-11'
            data-action-id={ENTITY_ACTION_IDS.receivableSetFlag}
            disabled={isSaving || invalid}
            onClick={() => onSave({ kind, note: note.trim() || null, until: until || null, replaceBlock: blockExists || undefined })}
          >
            {t(blockExists ? 'receivables.flag.replaceBlock' : 'receivables.flag.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
