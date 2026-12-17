import * as React from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { Plus } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
    DialogFooter,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCreateRevenueGroup, useRevenueGroupTaxRates, useRevenueGroups } from "@/api/useFinance"
import { getErrorMessage, getFieldIssueMessage } from "@/api/api-error"
import { RevenueGroupAccountField, RevenueGroupNameField } from "@/components/revenue-group-fields"
import { accountNumberOwner, accountFormatError, blankFieldErrors, revenueGroupFieldErrorsFromApi, sharedAccountGroupNames, type RevenueGroupFieldErrors } from "@/components/revenue-group-form"
import { sortedRateOptions } from "@/components/revenue-group-tax-rate"

/**
 * Dialog for creating a finance revenue group from settings.
 */
export function AddRevenueGroupDialog({ assignPath }: { assignPath?: string | null }) {
    const navigate = useNavigate()
    const { t } = useTranslation(['settings', 'common'])
    const [open, setOpen] = React.useState(false)
    const createMutation = useCreateRevenueGroup()
    const { data: groups } = useRevenueGroups()
    const [fieldErrors, setFieldErrors] = React.useState<RevenueGroupFieldErrors>({})
    const [accountNumber, setAccountNumber] = React.useState('')
    const accountOwner = accountNumberOwner(groups, accountNumber)
    const fieldError = (code?: string) => (code ? getFieldIssueMessage(code) || getErrorMessage({ data: { code } }) : null)
    const nameError = fieldError(fieldErrors.name)
    const accountError = fieldError(fieldErrors.account_number)
    const { data: allowedRates } = useRevenueGroupTaxRates({ enabled: open })
    const rates = sortedRateOptions(allowedRates)
    const [rateChoice, setRateChoice] = React.useState<string | null>(null)
    const chosenRate = rateChoice !== null && rates.includes(rateChoice) ? rateChoice : rates[0]
    const taxRate = chosenRate === undefined ? null : Number(chosenRate)
    const rateError = fieldError(fieldErrors.tax_rate)
    const liveAccountError = fieldError(accountFormatError(accountNumber))

    /** Opens/closes the dialog and resets the rate selection on every close. */
    const handleOpenChange = (next: boolean) => {
        setOpen(next)
        if (!next) {
            setRateChoice(null)
            setFieldErrors({})
            setAccountNumber('')
        }
    }

    /**
     * Collects form values and submits a typed create payload to the API.
     */
    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (taxRate === null) return
        const formData = new FormData(e.currentTarget)
        const name = String(formData.get("name") ?? "")
        const blank = blankFieldErrors({ name, account_number: accountNumber })
        setFieldErrors(blank)
        if (Object.keys(blank).length > 0) return

        try {
            const created = await createMutation.mutateAsync({
                name: name.trim(),
                tax_rate: parseFloat(String(taxRate)),
                account_number: accountNumber.trim(),
                is_default: formData.get("is_default") === "on",
            })

            const sharedWith = sharedAccountGroupNames(created)
            const description = [
                assignPath ? t('revenueGroups.toast.createdHint') : null,
                sharedWith.length > 0 ? t('revenueGroups.toast.accountShared', { names: sharedWith.join(', ') }) : null,
            ].filter(Boolean).join(' ')
            toast.success(t('revenueGroups.toast.created'), {
                description: description || undefined,
                action: assignPath ? { label: t('revenueGroups.toast.assign'), onClick: () => navigate(assignPath) } : undefined,
            })
            handleOpenChange(false)
        } catch (error) {
            const fromApi = revenueGroupFieldErrorsFromApi(error)
            setFieldErrors(fromApi)
            if (Object.keys(fromApi).length === 0) toast.error(getErrorMessage(error, t('revenueGroups.toast.createFailed')))
        }
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button size="sm">
                    <Plus className="mr-2 h-4 w-4" /> {t('revenueGroups.addDialog.trigger')}
                </Button>
            </DialogTrigger>
            <DialogContent>
                <form onSubmit={handleSubmit}>
                    <DialogHeader>
                        <DialogTitle>{t('revenueGroups.addDialog.title')}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <RevenueGroupNameField error={nameError} onEdit={() => setFieldErrors((prev) => ({ ...prev, name: undefined }))} />
                        <div className="grid grid-cols-2 gap-4">
                            <div className="grid gap-2">
                                <Label htmlFor="tax_rate">{t('revenueGroups.addDialog.taxRate')}</Label>
                                <Select value={chosenRate ?? ''} onValueChange={(value) => { setRateChoice(value); setFieldErrors((prev) => ({ ...prev, tax_rate: undefined })) }}>
                                    <SelectTrigger id="tax_rate" aria-invalid={rateError ? true : undefined} aria-describedby={rateError ? 'tax_rate-error' : undefined}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {rates.map((rate) => (
                                            <SelectItem key={rate} value={rate} className="max-sm:min-h-11">{rate} %</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                {rateError ? <p id="tax_rate-error" role="alert" className="text-sm text-destructive">{rateError}</p> : null}
                            </div>
                            <RevenueGroupAccountField
                                value={accountNumber}
                                error={accountError ?? liveAccountError}
                                ownerName={accountOwner}
                                onChange={(value) => { setAccountNumber(value); setFieldErrors((prev) => ({ ...prev, account_number: undefined })) }}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <Checkbox id="is_default" name="is_default" />
                            <Label htmlFor="is_default" className="flex min-h-11 flex-1 cursor-pointer items-center">{t('revenueGroups.addDialog.defaultCheckbox')}</Label>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" disabled={createMutation.isPending || taxRate === null}>
                            {createMutation.isPending ? t('revenueGroups.addDialog.creating') : t('revenueGroups.addDialog.create')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
