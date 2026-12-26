import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useOrderSetupMutations, type OrderFileSpec, type OrderFormat } from '@/api/order-files'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { OrderColumnEditor } from './OrderColumnEditor'
import { OrderFormatPreview } from './OrderFormatPreview'
import { formatProblem, NEW_FORMAT, ORDER_RECORD_FIELDS } from './order-format-draft'
import { SelectField } from './SelectField'

function FileOptions({ spec, onChange }: { spec: OrderFileSpec; onChange: (patch: Partial<OrderFileSpec>) => void }) {
  const { t } = useTranslation('finance')
  return (
    <div className='grid gap-2 sm:grid-cols-2'>
      <SelectField
        id='order-format-type'
        label={t('orderSetup.fileType')}
        value={spec.fileType}
        options={(['CSV', 'FIXED'] as const).map((value) => ({ value, label: t(`orderSetup.fileTypes.${value}`) }))}
        onChange={(value) => onChange({ fileType: value as OrderFileSpec['fileType'] })}
      />
      {spec.fileType === 'CSV' && (
        <SelectField
          id='order-format-delimiter'
          label={t('orderSetup.delimiter')}
          value={spec.delimiter}
          options={[';', ',', '|', '\t'].map((value) => ({ value, label: value === '\t' ? t('orderSetup.tab_character') : value }))}
          onChange={(value) => onChange({ delimiter: value as OrderFileSpec['delimiter'] })}
        />
      )}
      <SelectField
        id='order-format-charset'
        label={t('orderSetup.charset')}
        value={spec.charset}
        options={['utf-8', 'utf-8-bom', 'windows-1252', 'iso-8859-1'].map((value) => ({ value, label: value }))}
        onChange={(value) => onChange({ charset: value as OrderFileSpec['charset'] })}
      />
      <SelectField
        id='order-format-lineend'
        label={t('orderSetup.lineEnd')}
        value={spec.lineEnd}
        options={['CRLF', 'LF'].map((value) => ({ value, label: value }))}
        onChange={(value) => onChange({ lineEnd: value as OrderFileSpec['lineEnd'] })}
      />
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={spec.header} onChange={(event) => onChange({ header: event.target.checked })} />
        {t('orderSetup.headerLine')}
      </label>
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={spec.wholeQuantities} onChange={(event) => onChange({ wholeQuantities: event.target.checked })} />
        {t('orderSetup.wholeQuantities')}
      </label>
    </div>
  )
}

type SpecProps = { spec: OrderFileSpec; onChange: (patch: Partial<OrderFileSpec>) => void }

function RecordEditor({ kind, spec, onChange }: SpecProps & { kind: 'headerRecord' | 'trailerRecord' }) {
  const { t } = useTranslation('finance')
  return (
    <OrderColumnEditor
      idPrefix={`order-${kind}`}
      legend={t(`orderSetup.${kind}`)}
      addLabel={t(`orderSetup.add.${kind}`)}
      fields={ORDER_RECORD_FIELDS}
      columns={spec[kind] ?? []}
      onChange={(columns) => onChange({ [kind]: columns })}
    />
  )
}

/** Name of the order file and of the empty file some portals wait for. */
function FileNames({ spec, onChange }: SpecProps) {
  const { t } = useTranslation('finance')
  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-2'>
        <h3 className='text-sm font-medium'>{t('orderSetup.fileNames')}</h3>
        <InfoHint label={t('orderSetup.nameHintLabel')}>{t('orderSetup.nameInfo')}</InfoHint>
      </div>
      <div className='grid gap-2 sm:grid-cols-2'>
        <div className='space-y-1'>
          <Label htmlFor='order-format-filename'>{t('orderSetup.fileName')}</Label>
          <Input id='order-format-filename' className='min-h-11' maxLength={80} placeholder='{order}-{brand}' value={spec.fileName ?? ''} onChange={(event) => onChange({ fileName: event.target.value || undefined })} />
        </div>
        <div className='space-y-1'>
          <Label htmlFor='order-format-signal'>{t('orderSetup.signalFile')}</Label>
          <Input id='order-format-signal' className='min-h-11' maxLength={80} placeholder='{name}.ok' value={spec.signalFile ?? ''} onChange={(event) => onChange({ signalFile: event.target.value || undefined })} />
        </div>
      </div>
    </div>
  )
}

export function OrderFormatDialog({
  vendorId,
  format,
  onClose,
}: {
  vendorId: string
  /** null: a new format. */
  format: OrderFormat | null
  onClose: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const { saveFormat } = useOrderSetupMutations(vendorId)
  const [name, setName] = useState(format?.name ?? '')
  const [spec, setSpec] = useState<OrderFileSpec>(format?.spec ?? NEW_FORMAT)
  const problem = formatProblem(name, spec)
  const reason = problem ? t(`orderSetup.problems.${problem}`, { ns: 'finance' }) : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await saveFormat.mutateAsync({ id: format?.id, name, spec })
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone className='max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{format ? t('orderSetup.editFormat', { ns: 'finance' }) : t('orderSetup.addFormat', { ns: 'finance' })}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className='space-y-4'>
          <div className='space-y-1'>
            <Label htmlFor='order-format-name'>{t('orderSetup.formatName', { ns: 'finance' })} *</Label>
            <Input id='order-format-name' aria-required className='min-h-11' maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <FileOptions spec={spec} onChange={(patch) => setSpec((current) => ({ ...current, ...patch }))} />
          <RecordEditor kind='headerRecord' spec={spec} onChange={(patch) => setSpec((current) => ({ ...current, ...patch }))} />
          <OrderColumnEditor columns={spec.columns} onChange={(columns) => setSpec((current) => ({ ...current, columns }))} />
          <RecordEditor kind='trailerRecord' spec={spec} onChange={(patch) => setSpec((current) => ({ ...current, ...patch }))} />
          <FileNames spec={spec} onChange={(patch) => setSpec((current) => ({ ...current, ...patch }))} />
          <OrderFormatPreview vendorId={vendorId} spec={spec} />
          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
              {t('actions.cancel', { ns: 'finance' })}
            </Button>
            <div className='grid gap-1 sm:justify-items-end'>
              <Button type='submit' className='min-h-11' disabled={Boolean(problem) || saveFormat.isPending} aria-describedby={disabledReasonDescribedBy('order-format-reason', reason)}>
                {t('orderSetup.save', { ns: 'finance' })}
              </Button>
              <DisabledReason id='order-format-reason' reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
