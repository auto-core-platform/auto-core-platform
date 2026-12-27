import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import type { VendorCreateRequest } from './useVendorPendingCreate'
import type { ReopenedCreate } from '@/features/interaction/use-list-pending-create'
import { Button } from '@/components/ui/button'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { BrandMultiSelect } from '@/components/BrandMultiSelect'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { VendorDuplicateHint, parseAccountNumberTaken } from './vendor-duplicate'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, VENDOR_NAME_MAX_LENGTH } from './vendor-fields'
import { useVendorCreateDetails } from './useVendorCreateDetails'
import { VendorLetterheadFields, VendorTermsFields, useCreateErrorText } from './VendorDialogFields'
import { useAccess } from '@/access/use-access'
import { canManageVendorBank } from '@/features/actions/action-role-predicates'

/** Visual required marker (no DOM text, so the accessible label name stays unchanged). */
const REQUIRED_LABEL_CLASS = "after:ml-0.5 after:text-destructive after:content-['*']"

function blankFieldError(show: boolean, value: string, message: string): string | null {
    return show && !value.trim() ? message : null
}

interface VendorTextFieldProps {
    id: string
    label: string
    value: string
    onChange: (value: string) => void
    maxLength: number
    error: string | null
}

function VendorTextField({ id, label, value, onChange, maxLength, error }: VendorTextFieldProps) {
    return (
        <div className="grid gap-2">
            <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
            <Input
                id={id}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                maxLength={maxLength}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                required
            />
            {error && (
                <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}

type Refusal = { message: string; accountNumber: boolean }

/** The refusal of a create taken back with "Bearbeiten": at the account number field when it names it, else above the button. */
function RefusalNote({ refusal, onAccountNumber = false }: { refusal: Refusal | null; onAccountNumber?: boolean }) {
    if (!refusal || refusal.accountNumber !== onAccountNumber) return null
    return (
        <p
            id={onAccountNumber ? 'accountNumber-error' : undefined}
            role="alert"
            className="text-sm text-destructive"
            data-testid={onAccountNumber ? undefined : 'vendor-create-refused'}
        >
            {refusal.message}
        </p>
    )
}

interface VendorDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreate: (input: VendorCreateRequest) => void
    /** A refused create to edit again: opens the dialog with its entries and the refusal at the field. */
    draft?: ReopenedCreate<VendorCreateRequest> | null
    onDraftConsumed?: () => void
}

export function VendorDialog({ open, onOpenChange, onCreate, draft, onDraftConsumed }: VendorDialogProps) {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const [name, setName] = useState('')
    const [email, setEmail] = useState('')
    const details = useVendorCreateDetails()
    const { restore } = details
    const canEditBank = canManageVendorBank(useAccess())
    const errorText = useCreateErrorText()
    const emailError = errorText(details.errors.email)
    const [accountNumber, setAccountNumber] = useState('')
    const [selectedBrandIds, setSelectedBrandIds] = useState<number[]>([])
    const [showErrors, setShowErrors] = useState(false)
    const submitted = useRef(false)
    const [refusal, setRefusal] = useState<Refusal | null>(null)
    const nameError = blankFieldError(showErrors, name, t('vendors.dialog.errors.nameRequired'))

    useEffect(() => {
        if (open) submitted.current = false
    }, [open])

    useEffect(() => {
        if (!draft) return
        const { payload, error } = draft
        setName(payload.name)
        setEmail(payload.email ?? '')
        setAccountNumber(payload.account_number ?? '')
        setSelectedBrandIds(payload.brandIds)
        const atField = restore(payload.details, error)
        setRefusal(atField ? null : { message: draft.message, accountNumber: Boolean(parseAccountNumberTaken(error)) })
        onOpenChange(true)
        onDraftConsumed?.()
    }, [draft, restore, onDraftConsumed, onOpenChange])

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        if (submitted.current) return
        if (!name.trim()) {
            setShowErrors(true)
            return
        }
        if (!details.validate()) return
        submitted.current = true
        setRefusal(null)
        onCreate({
            name: name.trim(),
            email: email.trim() || null,
            account_number: accountNumber.trim() || null,
            brandIds: selectedBrandIds,
            details: details.toRequest(canEditBank),
        })
        onOpenChange(false)
        resetForm()
    }

    const resetForm = () => {
        setName('')
        setEmail('')
        setAccountNumber('')
        setSelectedBrandIds([])
        setShowErrors(false)
        details.reset()
    }

    const handleOpenChange = (next: boolean) => {
        if (!next) {
            setShowErrors(false)
            setRefusal(null)
            details.clearErrors()
        }
        onOpenChange(next)
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>{t('vendors.dialog.title')}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    <VendorTextField
                        id="name"
                        label={t('columns.name')}
                        value={name}
                        onChange={setName}
                        maxLength={VENDOR_NAME_MAX_LENGTH}
                        error={nameError}
                    />
                    <Button
                        type="button"
                        variant="ghost"
                        className="min-h-11 justify-start px-0"
                        aria-expanded={details.expanded}
                        data-action-exempt="ui-state"
                        onClick={details.toggle}
                    >
                        <ChevronDown className={details.expanded ? 'mr-2 h-4 w-4 rotate-180' : 'mr-2 h-4 w-4'} aria-hidden="true" />
                        {t('vendors.dialog.moreDetails')}
                    </Button>
                    {details.expanded && <VendorLetterheadFields {...details.fieldProps} />}
                    <div className="grid gap-2">
                        <Label htmlFor="email">{t('columns.email')}</Label>
                        <Input
                            id="email"
                            type="email"
                            value={email}
                            onChange={(e) => {
                                setEmail(e.target.value)
                                details.clearError('email')
                            }}
                            aria-invalid={emailError ? true : undefined}
                            aria-describedby={emailError ? 'email-error' : undefined}
                        />
                        {emailError && (
                            <p id="email-error" role="alert" className="text-sm text-destructive">
                                {emailError}
                            </p>
                        )}
                    </div>
                    {details.expanded && <VendorTermsFields {...details.fieldProps} canEditBank={canEditBank} />}
                    <VendorDuplicateHint name={name} email={email} />
                    <div className="grid gap-2">
                        <div className="flex items-center gap-1">
                            <Label htmlFor="accountNumber">{t('vendors.dialog.accountNumber')}</Label>
                            <InfoHint label={t('vendors.dialog.accountNumberHintLabel')}>
                                {t('vendors.dialog.accountNumberHint')}
                            </InfoHint>
                        </div>
                        <Input
                            id="accountNumber"
                            value={accountNumber}
                            onChange={(e) => {
                                setAccountNumber(e.target.value)
                                setRefusal((current) => (current?.accountNumber ? null : current))
                            }}
                            maxLength={VENDOR_ACCOUNT_NUMBER_MAX_LENGTH}
                            aria-invalid={refusal?.accountNumber ? true : undefined}
                            aria-describedby={refusal?.accountNumber ? 'accountNumber-error' : undefined}
                        />
                        <RefusalNote refusal={refusal} onAccountNumber />
                    </div>
                    <div className="grid gap-2">
                        <Label>{t('columns.supportedBrands')}</Label>
                        <BrandMultiSelect 
                            value={selectedBrandIds} 
                            onChange={setSelectedBrandIds} 
                            ariaLabel={t('vendors.dialog.supportedBrandsAria')}
                        />
                    </div>
                    <RefusalNote refusal={refusal} />
                    <DialogFooter>
                        <Button type="submit" className="max-sm:min-h-11">
                            {t('vendors.dialog.saveVendor')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
