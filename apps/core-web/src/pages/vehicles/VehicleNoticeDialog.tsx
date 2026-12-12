import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateVehicleNotice, useUpdateVehicleNotice, type VehicleNotice } from '@/api/vehicle-notices'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { MANUAL_NOTICE_TYPES, formatVehicleNoticeType, type ManualNoticeType } from './vehicle-notice-model'
import { Textarea } from '@/components/ui/textarea'

type VehicleNoticeDialogProps = {
  vehicleId: string
  /** The notice being edited; null creates a new one. */
  notice: VehicleNotice | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

type FormState = { type: ManualNoticeType; title: string; body: string }

function initialState(notice: VehicleNotice | null): FormState {
  return {
    type: notice?.type === 'REMARK' ? 'REMARK' : 'WARNING',
    title: notice?.title ?? '',
    body: notice?.body ?? '',
  }
}

function NoticeTypeField({
  value,
  onChange,
}: {
  value: ManualNoticeType
  onChange: (value: ManualNoticeType) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='space-y-2'>
      <Label htmlFor='notice-type'>{t('notices.dialog.type')}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as ManualNoticeType)}>
        <SelectTrigger id='notice-type'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MANUAL_NOTICE_TYPES.map((option) => (
            <SelectItem key={option} value={option}>
              {formatVehicleNoticeType(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function NoticeTextFields({ form, onChange }: { form: FormState; onChange: (form: FormState) => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='notice-title'>{t('notices.dialog.noticeTitle')}</Label>
        <Input
          id='notice-title'
          maxLength={255}
          value={form.title}
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='notice-body'>{t('notices.dialog.body')}</Label>
        <Textarea
          id='notice-body'
          maxLength={4000}
          className='flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm'
          value={form.body}
          onChange={(event) => onChange({ ...form, body: event.target.value })}
        />
      </div>
    </>
  )
}

function useNoticeSave(vehicleId: string, notice: VehicleNotice | null, form: FormState, onClose: () => void) {
  const { t } = useTranslation('vehicles')
  const create = useCreateVehicleNotice(vehicleId)
  const update = useUpdateVehicleNotice(vehicleId)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    const title = form.title.trim()
    if (!title) {
      setError(t('notices.dialog.titleRequired'))
      return
    }
    setError(null)
    const body = form.body.trim() || null
    try {
      if (notice) {
        await update.mutateAsync({ id: notice.id, data: { title, body } })
      } else {
        await create.mutateAsync({ type: form.type, title, body })
      }
      toast.success(t('notices.saved'))
      onClose()
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError, t('notices.saveFailed')))
    }
  }

  return { save, error, pending: create.isPending || update.isPending }
}

function VehicleNoticeForm({
  vehicleId,
  notice,
  onClose,
}: {
  vehicleId: string
  notice: VehicleNotice | null
  onClose: () => void
}) {
  const { t } = useTranslation('vehicles')
  const [form, setForm] = useState<FormState>(() => initialState(notice))
  const { save, error, pending } = useNoticeSave(vehicleId, notice, form, onClose)

  return (
    <div className='space-y-4'>
      {notice ? null : <NoticeTypeField value={form.type} onChange={(type) => setForm({ ...form, type })} />}
      <NoticeTextFields form={form} onChange={setForm} />
      {error ? (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      ) : null}
      <DialogFooter className='flex-row justify-end gap-2'>
        <Button variant='outline' onClick={onClose}>
          {t('notices.dialog.cancel')}
        </Button>
        <Button onClick={() => void save()} disabled={pending}>
          {t('notices.dialog.save')}
        </Button>
      </DialogFooter>
    </div>
  )
}

export function VehicleNoticeDialog({ vehicleId, notice, open, onOpenChange }: VehicleNoticeDialogProps) {
  const { t } = useTranslation('vehicles')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md' fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{notice ? t('notices.dialog.editTitle') : t('notices.dialog.addTitle')}</DialogTitle>
        </DialogHeader>
        {open ? <VehicleNoticeForm vehicleId={vehicleId} notice={notice} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}
