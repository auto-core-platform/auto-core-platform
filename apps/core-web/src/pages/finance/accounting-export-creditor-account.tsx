import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { accountingExportKeys } from '@/api/useAccountingExports'
import type { AccountingExportReadinessDocument } from '@/api/useAccountingExportReadiness'
import { useUpdateVendor } from '@/api/vendors'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createSetCreditorAccountAction, type CreditorAccountVendor } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { parseAccountNumberTaken } from '@/pages/vendors/vendor-duplicate'
import { BlockerActionLink } from './accounting-export-readiness-actions'

/** Same rule as the API's export check (`ACCOUNT_NUMBER_PATTERN`). */
const CREDITOR_ACCOUNT_PATTERN = /^[0-9]{1,9}$/

const vendorOf = (row: AccountingExportReadinessDocument): CreditorAccountVendor | null =>
  row.vendorId ? { id: row.vendorId, name: row.partyName ?? '' } : null

/** Suppliers on screen that are blocked for a missing creditor account, each once. */
function blockedVendors(rows: AccountingExportReadinessDocument[]): CreditorAccountVendor[] {
  const vendors = rows
    .filter((row) => row.blockers.some((blocker) => blocker.code === 'MISSING_CREDITOR_ACCOUNT'))
    .flatMap((row) => vendorOf(row) ?? [])
  return [...new Map(vendors.map((vendor) => [vendor.id, vendor])).values()]
}

/** State of the creditor account dialog; offers the same action in Cmd+K for the suppliers on screen. */
export function useCreditorAccountDialog(rows: AccountingExportReadinessDocument[] | undefined) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [vendor, setVendor] = useState<CreditorAccountVendor | null>(null)
  const definitions = useMemo(() => [createSetCreditorAccountAction(t)], [t])
  const record = useMemo(() => ({ vendors: blockedVendors(rows ?? []) }), [rows])
  const context = useMemo(() => ({ open: setVendor }), [])
  usePublishPageActions(definitions, record, context, access)
  return { vendor, open: setVendor, close: () => setVendor(null) }
}

/**
 * What the row offers for one blocker: the creditor account is entered right here (AUT-2890). Roles
 * without `vendor.update` and every other reason keep the link to the place that fixes it.
 */
export function BlockerAction({
  code,
  row,
  legalEntityId,
  onSetCreditorAccount,
}: {
  code: AccountingExportReadinessDocument['blockers'][number]['code']
  row: AccountingExportReadinessDocument
  legalEntityId: string
  onSetCreditorAccount: (vendor: CreditorAccountVendor) => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const action = createSetCreditorAccountAction(t)
  const vendor = code === 'MISSING_CREDITOR_ACCOUNT' ? vendorOf(row) : null
  if (!vendor || !action.isAllowed(access)) {
    return <BlockerActionLink code={code} documentHref={row.href} legalEntityId={legalEntityId} />
  }
  return (
    <RegistryActionButton
      action={action}
      record={{ vendors: [vendor] }}
      runContext={{ open: onSetCreditorAccount }}
      access={access}
      showIcon={false}
      variant="outline"
      className="h-auto min-h-11 whitespace-normal px-2 text-xs sm:min-h-8 sm:pointer-coarse:min-h-11"
    />
  )
}

/** Saves the creditor account at the supplier, then every document is checked again. */
export function CreditorAccountDialog({
  vendor,
  onClose,
  onSaved,
}: {
  vendor: CreditorAccountVendor
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation('finance')
  const queryClient = useQueryClient()
  const updateVendor = useUpdateVendor()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const accountNumber = value.trim()
  const reason = accountNumber ? null : t('accountingExportReadiness.creditorAccount.emptyReason')

  useEffect(() => setError(null), [value])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!accountNumber || updateVendor.isPending) return
    if (!CREDITOR_ACCOUNT_PATTERN.test(accountNumber)) {
      setError(t('accountingExportReadiness.creditorAccount.invalid'))
      return
    }
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: { account_number: accountNumber } })
    } catch (saveError: unknown) {
      const fallback = t('accountingExportReadiness.creditorAccount.failed')
      // A taken number names the other supplier: retrying it would never work.
      const explain = parseAccountNumberTaken(saveError) ? getErrorMessage : getPermissionAwareErrorMessage
      setError(explain(saveError, fallback))
      return
    }
    toast.success(t('accountingExportReadiness.creditorAccount.saved'))
    void queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
    onSaved()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="sm:max-w-[425px]"
        aria-describedby="creditor-account-vendor"
        // The field, not the hint button before it, takes the focus.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          inputRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('accountingExportReadiness.creditorAccount.action')}</DialogTitle>
          <p id="creditor-account-vendor" className="break-words text-sm text-muted-foreground">
            {vendor.name}
          </p>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="creditor-account">{t('accountingExportReadiness.creditorAccount.label')}</Label>
              <InfoHint label={t('vendors.dialog.accountNumberHintLabel')}>
                {t('vendors.detail.accountNumberRule')}
              </InfoHint>
            </div>
            <Input
              id="creditor-account"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              inputMode="numeric"
              autoComplete="off"
              ref={inputRef}
              className="max-sm:min-h-11"
              aria-required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'creditor-account-error' : undefined}
            />
            {error ? (
              <p id="creditor-account-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="flex-col gap-1 sm:flex-col">
            <Button
              type="submit"
              className="max-sm:min-h-11"
              disabled={Boolean(reason) || updateVendor.isPending}
              aria-describedby={disabledReasonDescribedBy('creditor-account-reason', reason)}
            >
              {t('accountingExportReadiness.creditorAccount.save')}
            </Button>
            <DisabledReason id="creditor-account-reason" reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
