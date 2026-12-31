import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp, Loader2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import { useMySites, type MeSite } from '@/api/sites'
import { useUploadSupplierEInvoice } from '@/api/supplier-e-invoices'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { cn } from '@/lib/utils'
import { useReviewParam } from './review-param'
import { uploadOutcome, type UploadOutcome } from './review-step'

const ACCEPT = '.xml,.pdf,application/xml,text/xml,application/pdf'

type UploadRow = { name: string; state: 'waiting' | 'checking' | UploadOutcome; error?: string }

const OUTCOME_KEYS = {
  draft: 'purchaseBills.eInvoice.upload.outcome.draft',
  review: 'purchaseBills.eInvoice.upload.outcome.review',
  existing: 'purchaseBills.eInvoice.upload.outcome.existing',
  none: 'purchaseBills.eInvoice.upload.outcome.none',
  failed: 'purchaseBills.eInvoice.upload.failed',
} as const satisfies Record<UploadOutcome['kind'], string>

/** Companies of the user's sites, each once. */
function companiesOf(sites: MeSite[]): { id: string; name: string }[] {
  const names = new Map(sites.map((site) => [site.legalEntityId, site.legalEntityName ?? site.name]))
  return [...names].map(([id, name]) => ({ id, name }))
}

/** The receiving company: the one of the active site, until another one is picked. */
function useReceivingCompany() {
  const { data: sites = [], isLoading } = useMySites()
  const activeSiteId = useAuthSession().data?.activeSiteId
  const [picked, setPicked] = useState('')
  const companies = companiesOf(sites)
  const preset = companies.length === 1 ? companies[0].id : sites.find((site) => site.id === activeSiteId)?.legalEntityId
  return { companies, isLoading, companyId: picked || preset || '', setCompanyId: setPicked }
}

/** Sends one file after the other, so every file has its own result. */
function useUploadQueue(companyId: string) {
  const { t } = useTranslation('finance')
  const upload = useUploadSupplierEInvoice()
  const [rows, setRows] = useState<UploadRow[]>([])
  const [busy, setBusy] = useState(false)

  const start = async (files: File[]) => {
    if (busy || !companyId || files.length === 0) return
    const offset = rows.length
    const setRow = (index: number, row: Partial<UploadRow>) =>
      setRows((current) => current.map((entry, at) => (at === offset + index ? { ...entry, ...row } : entry)))
    setBusy(true)
    setRows((current) => [...current, ...files.map(({ name }) => ({ name, state: 'waiting' as const }))])
    for (const [index, file] of files.entries()) {
      setRow(index, { state: 'checking' })
      try {
        const outcome = uploadOutcome(await upload.mutateAsync({ legalEntityId: companyId, file }))
        const code = outcome.errorCode
        setRow(index, { state: outcome, error: code ? getErrorMessage({ data: { code } }) : undefined })
      } catch (error) {
        setRow(index, { state: { kind: 'failed' }, error: getErrorMessage(error, t('purchaseBills.eInvoice.upload.failed')) })
      }
    }
    setBusy(false)
  }
  return { rows, busy, start }
}

function OutcomeLink({ outcome, onFollow }: { outcome: UploadOutcome; onFollow: () => void }) {
  const { t } = useTranslation('finance')
  const { reviewLink } = useReviewParam()
  const target = outcome.billId
    ? { to: `/purchase-bills/${outcome.billId}`, label: t('purchaseBills.eInvoice.upload.openBill') }
    : outcome.receiptId
      ? { to: reviewLink(outcome.receiptId), label: t('purchaseBills.eInvoice.upload.openReview') }
      : null
  if (!target) return null
  return (
    <Button variant="outline" className="min-h-11 shrink-0" asChild>
      <Link to={target.to} onClick={onFollow}>
        {target.label}
      </Link>
    </Button>
  )
}

function UploadResultRow({ row, onFollow }: { row: UploadRow; onFollow: () => void }) {
  const { t } = useTranslation('finance')
  const { state } = row
  const outcome = typeof state === 'object' ? state : null
  const text = outcome
    ? (row.error ?? t(OUTCOME_KEYS[outcome.kind]))
    : t(state === 'checking' ? 'purchaseBills.eInvoice.upload.checking' : 'purchaseBills.eInvoice.upload.waiting')
  return (
    <li className="flex items-center justify-between gap-2 py-2" data-testid="e-invoice-upload-row">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium">{row.name}</p>
        <p className={cn('text-sm text-muted-foreground', outcome?.kind === 'failed' && 'text-destructive')}>{text}</p>
      </div>
      {outcome && <OutcomeLink outcome={outcome} onFollow={onFollow} />}
    </li>
  )
}

function FilePicker({ disabled, busy, describedBy, onPick }: {
  disabled: boolean
  busy: boolean
  describedBy: string | undefined
  onPick: (files: File[]) => void
}) {
  const { t } = useTranslation('finance')
  const Icon = busy ? Loader2 : FileUp
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center text-sm"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        if (!disabled) onPick(Array.from(event.dataTransfer.files))
      }}
    >
      <p className="text-muted-foreground">{t('purchaseBills.eInvoice.upload.drop')}</p>
      <Button className="min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring" asChild>
        <label aria-disabled={disabled} className={disabled ? 'pointer-events-none opacity-50' : 'cursor-pointer'}>
          <Icon className={cn('mr-2 h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
          {t('purchaseBills.eInvoice.upload.choose')}
          <input
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            disabled={disabled}
            aria-describedby={describedBy}
            data-testid="e-invoice-upload-input"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? [])
              event.target.value = ''
              onPick(picked)
            }}
          />
        </label>
      </Button>
    </div>
  )
}

function UploadContent({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('finance')
  const companyFieldId = useId()
  const reasonId = useId()
  const { companies, isLoading, companyId, setCompanyId } = useReceivingCompany()
  const { rows, busy, start } = useUploadQueue(companyId)
  const missingCompany = companies.length
    ? t('purchaseBills.eInvoice.upload.companyFirst')
    : t('purchaseBills.eInvoice.upload.noCompany')
  const reason = companyId || isLoading ? null : missingCompany

  return (
    <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{t('purchaseBills.eInvoice.upload.action')}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        {companies.length > 1 && (
          <div className="space-y-2">
            <Label htmlFor={companyFieldId} className={REQUIRED_LABEL_CLASS}>
              {t('purchaseBills.form.legalEntity')}
            </Label>
            <Select value={companyId} onValueChange={setCompanyId} disabled={busy}>
              <SelectTrigger id={companyFieldId} aria-required>
                <SelectValue placeholder={t('purchaseBills.form.legalEntityChoose')} />
              </SelectTrigger>
              <SelectContent>
                {companies.map((company) => (
                  <SelectItem key={company.id} value={company.id}>
                    {company.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <FilePicker
          disabled={busy || !companyId}
          busy={busy}
          describedBy={disabledReasonDescribedBy(reasonId, reason)}
          onPick={(files) => void start(files)}
        />
        <DisabledReason id={reasonId} reason={reason} />
        {rows.length > 0 && (
          <ul className="divide-y" aria-live="polite" aria-label={t('purchaseBills.eInvoice.upload.results')}>
            {rows.map((row, index) => (
              <UploadResultRow key={index} row={row} onFollow={onClose} />
            ))}
          </ul>
        )}
      </div>
    </DialogContent>
  )
}

/** AUT-4302: receive XRechnung and ZUGFeRD files; the server makes the draft when nothing is open. */
export function SupplierEInvoiceUploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <UploadContent onClose={() => onOpenChange(false)} />}
    </Dialog>
  )
}
