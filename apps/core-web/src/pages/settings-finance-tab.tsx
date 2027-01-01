import * as React from "react"
import { useTranslation } from "react-i18next"
import { format } from "date-fns"
import { Loader2, Save, AlertTriangle } from "lucide-react"
import { toast } from "sonner"

import type { FinanceSettings } from "@/api/types"
import { useFinanceSettings, useUpdateFinanceSettings } from "@/api/useFinance"
import { SettingsSectionHeading } from "@/components/settings/SettingsSectionHeading"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { IntegerInput } from "@/components/ui/integer-input"
import { DateField } from '@/components/ui/date-field'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { InfoHint } from "@/components/ui/info-hint"
import { Label } from "@/components/ui/label"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { AccountingExportSettingsPanel } from "@/components/settings/accounting-export-settings-panel"
import { LoanerChargeSettingsCard } from '@/components/settings/loaner-charge-settings-card'
import { DefaultRevenueGroupsSettings } from '@/components/settings/default-revenue-groups-settings'
import { CustomerPaymentDefaultSettings } from '@/components/settings/customer-payment-default-settings'
import { DunningSettingsCard } from '@/components/settings/dunning-settings'
import { InventoryCountFourEyesSettings } from '@/components/settings/inventory-count-four-eyes-settings'
import { SplitInvoicingSettings } from "@/components/settings/split-invoicing-settings"
import { WarrantyBrandSettings } from "@/components/settings/warranty-brand-settings"
import { EstimateOverrunSettings } from "@/components/settings/estimate-overrun-settings"
import { CustomerAdvanceDaysSetting, WriteOffLimitSettings } from '@/components/settings/write-off-limit-settings'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import { readInteger } from '@/lib/euro-input'
import { INVOICE_NUMBER_ALREADY_USED_CODE } from '@/lib/invoice-number-taken'
import { FinanceLegalEntityPicker } from './settings-finance-legal-entity-picker'
import {
    financeSavePayload,
    invoiceFieldState,
    invoiceNumberJump,
} from './settings-finance-invoice-number'
import { CreditNotePrefixField } from './settings-finance-credit-note-field'
import { useCreditNotePrefix } from './settings-finance-credit-note-prefix'
import { InvoiceNumberJumpDialog } from './settings-finance-jump-dialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { EInvoiceSellerCard } from '@/components/e-invoice/EInvoiceSellerCard'
import { FinancePeriodUnlock } from './settings-finance-period-unlock'
import { formatLockDate, isLockDateNotPast, latestLockDate, newlyLockedRange, previousMonthEnd } from './settings-finance-lock-date'
import { AccountingExportDraftNotice } from '@/components/finance/accounting-export-draft-notice'

/** Field messages the API returned for the number series; cleared when the user edits the field or switches entity. */
function useInvoiceServerErrors(fallbackMessage: string) {
    const [nextNumber, setNextNumber] = React.useState<string | null>(null)
    const [prefix, setPrefix] = React.useState<string | null>(null)
    const reset = React.useCallback(() => {
        setNextNumber(null)
        setPrefix(null)
    }, [])
    return {
        nextNumberServerError: nextNumber,
        prefixServerError: prefix,
        clearNextNumberError: () => setNextNumber(null),
        reset,
        /** Shows a known API code at its field; returns false when the error is something else. */
        showApiError: (error: unknown): boolean => {
            const code = normalizeApiError(error)?.code
            const message = getErrorMessage(error, fallbackMessage)
            const atNextNumber = code === 'INVOICE_NEXT_NUMBER_TOO_LOW' || code === INVOICE_NUMBER_ALREADY_USED_CODE
            if (atNextNumber) setNextNumber(message)
            const atPrefix = code === 'INVOICE_PREFIX_IN_USE' || code === 'INVOICE_PREFIX_USED_BY_CREDIT_NOTES'
            if (atPrefix) setPrefix(message)
            return atNextNumber || atPrefix
        },
    }
}

// Finance form state lives in the page (not in the tab) so unsaved edits survive a tab switch.
export function useFinanceSettingsForm(initialLegalEntityId?: string) {
    const { t } = useTranslation(['settings', 'common'])
    // Undefined = the legal entity of the active site; a pick switches the whole form to that entity.
    const [pickedLegalEntityId, setPickedLegalEntityId] = React.useState<string | undefined>(initialLegalEntityId)
    const { data: settings, isLoading } = useFinanceSettings(pickedLegalEntityId)
    const updateMutation = useUpdateFinanceSettings(pickedLegalEntityId)
    const legalEntities = settings?.legal_entities ?? []

    const [formState, setFormState] = React.useState({
        lock_date: "",
        invoice_prefix: "",
        next_invoice_number: "0"
    })
    const [isAlertOpen, setIsAlertOpen] = React.useState(false)
    const [numberJump, setNumberJump] = React.useState<ReturnType<typeof invoiceNumberJump>>(null)
    const [showInvoiceErrors, setShowInvoiceErrors] = React.useState(false)
    const serverErrors = useInvoiceServerErrors(t('finance.toast.updateFailed'))
    const creditNotes = useCreditNotePrefix(settings)
    const { nextNumberServerError, prefixServerError, reset: resetServerErrors } = serverErrors

    // The field keeps the typed text, so unreadable input also survives a tab switch.
    const nextNumber = readInteger(formState.next_invoice_number)

    const fields = invoiceFieldState({
        prefix: formState.invoice_prefix,
        nextNumber,
        showErrors: showInvoiceErrors,
        hasNextNumberServerError: nextNumberServerError !== null,
    })
    const prefixError = prefixServerError ?? (fields.prefixErrorKey ? t(fields.prefixErrorKey) : null)
    const nextNumberError = nextNumberServerError
        ?? (fields.nextNumberErrorKey ? t(fields.nextNumberErrorKey) : null)
    const invoiceNumberPreview = fields.preview

    const initialLockDate = settings?.lock_date ? format(new Date(settings.lock_date), 'yyyy-MM-dd') : ""

    React.useEffect(() => {
        if (settings) {
            resetServerErrors()
            setFormState({
                lock_date: settings.lock_date ? format(new Date(settings.lock_date), 'yyyy-MM-dd') : "",
                invoice_prefix: settings.invoice_prefix,
                next_invoice_number: String(settings.next_invoice_number)
            })
        }
    }, [settings, resetServerErrors])

    // A stored lock date that is already today or later (set before the API rule) stays valid while unchanged.
    const lockDateNotPast = formState.lock_date !== initialLockDate && isLockDateNotPast(formState.lock_date)

    const pendingJump = invoiceNumberJump(settings?.next_invoice_number ?? 0, nextNumber)

    const handleSaveRequest = (e: React.FormEvent) => {
        e.preventDefault()
        setShowInvoiceErrors(true)
        const creditPrefixInvalid = creditNotes.checkBeforeSave()
        if (lockDateNotPast || creditPrefixInvalid || fields.prefixIssue || fields.nextNumberInvalid) {
            return
        }
        if (initialLockDate && (!formState.lock_date || formState.lock_date < initialLockDate)) {
            toast.error(t('finance.fiscal.lockDateCannotRewind'))
            return
        }
        setNumberJump(pendingJump)
        if (!pendingJump) saveAfterNumberCheck()
    }

    const saveAfterNumberCheck = () => {
        setNumberJump(null)
        if (formState.lock_date && formState.lock_date !== initialLockDate) {
            setIsAlertOpen(true)
        } else {
            handleSave()
        }
    }

    const handleSave = async () => {
        try {
            const payload: Partial<FinanceSettings> = financeSavePayload({ ...formState, next_invoice_number: nextNumber }, {
                invoice_prefix: settings?.invoice_prefix ?? "",
                next_invoice_number: settings?.next_invoice_number ?? 0,
                lock_date: initialLockDate,
            })
            await updateMutation.mutateAsync({ ...payload, ...creditNotes.payload })
            toast.success(t('finance.toast.updated'))
            setIsAlertOpen(false)
        } catch (error) {
            if (creditNotes.showApiError(error) || serverErrors.showApiError(error)) {
                setIsAlertOpen(false)
                return
            }
            toast.error(t('finance.toast.updateFailed'))
        }
    }

    return {
        isLoading,
        initialLockDate,
        closingDate: settings?.closing_date?.slice(0, 10) ?? '',
        lockDateNotPast,
        formState,
        setFormState,
        prefixError,
        nextNumberError,
        clearNextNumberError: serverErrors.clearNextNumberError,
        // Both series errors depend on the prefix, so editing it drops them.
        clearSeriesErrors: resetServerErrors,
        legalEntities,
        selectedLegalEntityId: pickedLegalEntityId ?? settings?.legal_entity_id ?? '',
        selectLegalEntity: setPickedLegalEntityId,
        invoiceNumberPreview,
        creditNotes,
        isPending: updateMutation.isPending,
        isAlertOpen,
        setIsAlertOpen,
        handleSaveRequest,
        handleSave,
        numberJump,
        cancelNumberJump: () => setNumberJump(null),
        confirmNumberJump: saveAfterNumberCheck,
    }
}

type FinanceSettingsForm = ReturnType<typeof useFinanceSettingsForm>

function AdminOnlyHint({ canEdit }: { canEdit: boolean }) {
    const { t } = useTranslation(['settings'])
    if (canEdit) return null
    return <p className="text-sm text-muted-foreground" data-testid="finance-admin-only-hint">{t('finance.fiscal.adminOnlyHint')}</p>
}

function InvoiceNumberingSection({ form, canEdit }: { form: FinanceSettingsForm; canEdit: boolean }) {
    const { t } = useTranslation(['settings'])
    const { formState, setFormState } = form

    return (
        <div className="space-y-4">
            <SettingsSectionHeading title={t('finance.invoicing.title')} />
            <div className="grid grid-cols-2 items-start gap-4 max-w-md">
                <div className="grid gap-2">
                    <div className="flex min-h-5 items-center gap-1.5">
                        <Label htmlFor="prefix">{t('finance.invoicing.prefix')}</Label>
                        <InfoHint label={t('finance.invoicing.prefixHintLabel')}>
                            {t('finance.invoicing.prefixHint')}
                        </InfoHint>
                    </div>
                    <Input
                        id="prefix"
                        placeholder={t('finance.invoicing.prefixPlaceholder')}
                        className="min-h-11"
                        value={formState.invoice_prefix}
                        disabled={!canEdit}
                        aria-invalid={form.prefixError ? true : undefined}
                        aria-describedby="prefix-error"
                        onChange={e => {
                            form.clearSeriesErrors()
                            setFormState(prev => ({ ...prev, invoice_prefix: e.target.value }))
                        }}
                    />
                    {form.prefixError ? (
                        <p id="prefix-error" role="alert" className="text-sm text-destructive">{form.prefixError}</p>
                    ) : null}
                </div>
                <div className="grid gap-2">
                    <div className="flex min-h-5 items-center">
                        <Label htmlFor="next_number">{t('finance.invoicing.nextNumber')}</Label>
                    </div>
                    <IntegerInput
                        id="next_number"
                        className="min-h-11"
                        value={formState.next_invoice_number}
                        disabled={!canEdit}
                        aria-invalid={form.nextNumberError ? true : undefined}
                        aria-describedby="next_number-error"
                        onValueChange={(nextNumber, edited) => {
                            if (edited) form.clearNextNumberError()
                            setFormState(prev => ({ ...prev, next_invoice_number: nextNumber }))
                        }}
                    />
                    {form.nextNumberError ? (
                        <p id="next_number-error" role="alert" className="text-sm text-destructive">{form.nextNumberError}</p>
                    ) : null}
                </div>
            </div>
            {form.invoiceNumberPreview ? (
                <p aria-live="polite" className="text-sm font-medium" data-testid="invoice-number-preview">
                    {t('finance.invoicing.preview', { number: form.invoiceNumberPreview })}
                </p>
            ) : null}
            <CreditNotePrefixField series={form.creditNotes} canEdit={canEdit} />
        </div>
    )
}

/** The second date next to the lock date (AUT-4901): until then only accounting books. It is set on the export readiness page. */
function ClosingDateLine({ closingDate, lockDate }: { closingDate: string; lockDate: string }) {
    const { t, i18n } = useTranslation(['settings'])
    return (
        <p className="text-sm tabular-nums text-muted-foreground" data-testid="finance-closing-date">
            {closingDate > lockDate
                ? t('finance.fiscal.closingUntil', { date: formatIsoDateOnlyLocalized(closingDate, i18n.language) })
                : t('finance.fiscal.noClosing')}
        </p>
    )
}

function FiscalSettingsForm({ form, canEdit }: { form: FinanceSettingsForm; canEdit: boolean }) {
    const { t } = useTranslation(['settings', 'common'])
    const { formState, setFormState } = form
    const quickPick = previousMonthEnd()

    if (form.isLoading) {
        return (
            <SettingsTabLoadingState className="min-h-[200px]" />
        )
    }

    return (
        <form onSubmit={guardDateTextSubmit(form.handleSaveRequest)} noValidate className="space-y-8">
            <div className="grid gap-6 p-6 bg-card border rounded-lg shadow-sm">
                <div className="space-y-4">
                    <SettingsSectionHeading title={t('finance.fiscal.title')} />
                    <AdminOnlyHint canEdit={canEdit} />
                    <div className="grid gap-2 max-w-sm">
                        <Label htmlFor="lock_date">{t('finance.fiscal.lockDate')}</Label>
                        <DateField
                            id="lock_date"
                            aria-label={t('finance.fiscal.lockDate')}
                            value={formState.lock_date}
                            minDate={form.initialLockDate || undefined}
                            maxDate={form.initialLockDate > latestLockDate() ? form.initialLockDate : latestLockDate()}
                            disabled={!canEdit}
                            onChange={(lockDate) => setFormState(prev => ({ ...prev, lock_date: lockDate }))}
                        />
                        {form.lockDateNotPast ? (
                            <p role="alert" className="text-sm text-destructive">{t('finance.fiscal.lockDateNotPast')}</p>
                        ) : null}
                        <ClosingDateLine closingDate={form.closingDate} lockDate={form.initialLockDate} />
                        {canEdit && quickPick >= form.initialLockDate ? (
                            <Button
                                type="button"
                                variant="outline"
                                className="min-h-11 w-fit"
                                onClick={() => setFormState(prev => ({ ...prev, lock_date: quickPick }))}
                            >
                                {t('finance.fiscal.previousMonthEnd')}
                            </Button>
                        ) : null}
                        <FinancePeriodUnlock
                            canEdit={canEdit}
                            legalEntityId={form.selectedLegalEntityId}
                            lockDate={form.initialLockDate}
                        />
                    </div>
                </div>

                <hr />

                <InvoiceNumberingSection form={form} canEdit={canEdit} />
            </div>

            {canEdit ? (
                <div className="flex justify-end">
                    <Button type="submit" disabled={form.isPending}>
                        {form.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        {t('finance.saveChanges')}
                    </Button>
                </div>
            ) : null}
            <InvoiceNumberJumpDialog
                jump={form.numberJump}
                onCancel={form.cancelNumberJump}
                onConfirm={form.confirmNumberJump}
            />
        </form>
    )
}

/** Amount and age limits of open items. */
function FinanceThresholdSettings() {
    return (
        <>
            <WriteOffLimitSettings />
            <CustomerAdvanceDaysSetting />
        </>
    )
}

const FISCAL_TAB_ACTIONS: readonly string[] = [
    ENTITY_ACTION_IDS.financePeriodUnlock,
    ENTITY_ACTION_IDS.financeEInvoiceActivation,
]

export function FinanceSettingsTab({
    form,
    canManageExports,
    canSeeExportProfile = true,
    canEdit = false,
    openExportProfile = false,
    requestedAction = null,
}: {
    form: FinanceSettingsForm;
    canManageExports: boolean;
    /** The profile form is shown only to roles with legal_entity.accounting_profile.update. */
    canSeeExportProfile?: boolean;
    canEdit?: boolean;
    /** Deep link from the export readiness page: start on the accounting export sub tab. */
    openExportProfile?: boolean;
    /** The `?action=` set by Strg+K: some dialogs live on the fiscal sub tab. */
    requestedAction?: string | null;
}) {
    const { t } = useTranslation(['settings', 'common'])
    const [tab, setTab] = React.useState(openExportProfile ? 'accounting-export' : 'fiscal')
    if (requestedAction && FISCAL_TAB_ACTIONS.includes(requestedAction) && tab !== 'fiscal') setTab('fiscal')

    return (
        <Tabs value={tab} onValueChange={setTab} className="space-y-6">
            <TabsList>
                <TabsTrigger value="fiscal">{t('finance.subTabs.fiscal')}</TabsTrigger>
                {canManageExports ? (
                    <TabsTrigger value="accounting-export">{t('finance.subTabs.accountingExport')}</TabsTrigger>
                ) : null}
            </TabsList>
            <TabsContent value="fiscal" className="space-y-6">
                <FinanceLegalEntityPicker
                    entities={form.legalEntities}
                    value={form.selectedLegalEntityId}
                    onChange={form.selectLegalEntity}
                />
                <FiscalSettingsForm form={form} canEdit={canEdit} />
                {canEdit ? <EInvoiceSellerCard legalEntityId={form.selectedLegalEntityId} /> : null}
                {canEdit ? <SplitInvoicingSettings /> : null}
                <WarrantyBrandSettings canEdit={canEdit} />
                {canEdit ? <EstimateOverrunSettings /> : null}
                {canEdit ? (
                    <>
                        <FinanceThresholdSettings />
                        <DefaultRevenueGroupsSettings />
                        <LoanerChargeSettingsCard />
                        <InventoryCountFourEyesSettings />
                        <CustomerPaymentDefaultSettings />
                    </>
                ) : null}
                <DunningSettingsCard canEdit={canEdit} />
            </TabsContent>
            {canManageExports ? (
                <TabsContent value="accounting-export" className="space-y-6">
                    <AccountingExportSettingsPanel canManageExports={canManageExports} hideProfile={!canSeeExportProfile} />
                </TabsContent>
            ) : null}
        </Tabs>
    )
}

export function LockDateAlertDialog({ form }: { form: FinanceSettingsForm }) {
    const { t } = useTranslation(['settings', 'common'])

    return (
        <AlertDialog open={form.isAlertOpen} onOpenChange={form.setIsAlertOpen}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle className="flex items-center gap-2">
                        <AlertTriangle className="h-5 w-5 text-warning" />
                        {t('finance.lockDialog.title')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('finance.lockDialog.description')}
                    </AlertDialogDescription>
                    <AlertDialogDescription className="font-medium text-foreground">
                        {t('finance.lockDialog.lockedUntil', { date: formatLockDate(form.formState.lock_date) })}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AccountingExportDraftNotice
                    legalEntityId={form.selectedLegalEntityId}
                    {...newlyLockedRange(form.initialLockDate, form.formState.lock_date)}
                />
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={form.handleSave} className="bg-warning hover:bg-warning/90">
                        {t('finance.lockDialog.confirm')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
