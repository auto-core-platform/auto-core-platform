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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCreateRevenueGroup, useRevenueGroups } from "@/api/useFinance"
import { getErrorMessage } from "@/api/api-error"
import { RevenueGroupAccountField, RevenueGroupNameField } from "@/components/revenue-group-fields"
import { accountNumberOwner, blankFieldErrors, revenueGroupFieldErrorsFromApi, type RevenueGroupFieldErrors } from "@/components/revenue-group-form"
import { STANDARD_TAX_RATES, parseTaxRateInput } from "@/components/revenue-group-tax-rate"

const OTHER_RATE = 'other'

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
    const fieldError = (code?: string) => (code ? getErrorMessage({ data: { code } }) : null)
    const nameError = fieldError(fieldErrors.name)
    const accountError = fieldError(fieldErrors.account_number)
    const [rateChoice, setRateChoice] = React.useState<string>('20')
    const [customRate, setCustomRate] = React.useState('')
    const [confirmed, setConfirmed] = React.useState(false)
    const isOther = rateChoice === OTHER_RATE
    const taxRate = isOther ? parseTaxRateInput(customRate) : Number(rateChoice)
    const customInvalid = isOther && customRate !== '' && taxRate === null
    const canSubmit = taxRate !== null && (!isOther || confirmed)

    /** Opens/closes the dialog and resets the rate selection on every close. */
    const handleOpenChange = (next: boolean) => {
        setOpen(next)
        if (!next) {
            setRateChoice('20')
            setCustomRate('')
            setConfirmed(false)
            setFieldErrors({})
            setAccountNumber('')
        }
    }

    /**
     * Collects form values and submits a typed create payload to the API.
     */
    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (taxRate === null || !canSubmit) return
        const formData = new FormData(e.currentTarget)
        const name = String(formData.get("name") ?? "")
        const blank = blankFieldErrors({ name, account_number: accountNumber })
        setFieldErrors(blank)
        if (Object.keys(blank).length > 0) return

        try {
            await createMutation.mutateAsync({
                name: name.trim(),
                tax_rate: parseFloat(String(taxRate)),
                account_number: accountNumber.trim(),
                is_default: formData.get("is_default") === "on",
            })

            toast.success(
                t('revenueGroups.toast.created'),
                assignPath
                    ? {
                          description: t('revenueGroups.toast.createdHint'),
                          action: { label: t('revenueGroups.toast.assign'), onClick: () => navigate(assignPath) },
                      }
                    : undefined,
            )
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
                                <Select value={rateChoice} onValueChange={setRateChoice}>
                                    <SelectTrigger id="tax_rate">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {STANDARD_TAX_RATES.map((rate) => (
                                            <SelectItem key={rate} value={rate} className="max-sm:min-h-11">{rate} %</SelectItem>
                                        ))}
                                        <SelectItem value={OTHER_RATE} className="max-sm:min-h-11">{t('revenueGroups.addDialog.taxRateOther')}</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <RevenueGroupAccountField
                                value={accountNumber}
                                error={accountError}
                                ownerName={accountOwner}
                                onChange={(value) => { setAccountNumber(value); setFieldErrors((prev) => ({ ...prev, account_number: undefined })) }}
                            />
                        </div>
                        {isOther ? (
                            <div className="grid gap-2">
                                <Label htmlFor="tax_rate_custom">{t('revenueGroups.addDialog.taxRateCustom')}</Label>
                                <Input
                                    id="tax_rate_custom"
                                    inputMode="decimal"
                                    value={customRate}
                                    onChange={(e) => { setCustomRate(e.target.value); setConfirmed(false) }}
                                    aria-invalid={customInvalid}
                                />
                                {customInvalid ? (
                                    <p role="alert" className="text-sm text-destructive">{t('revenueGroups.addDialog.taxRateError')}</p>
                                ) : null}
                                <div className="flex items-center gap-2">
                                    <Checkbox id="tax_rate_confirm" checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
                                    <Label htmlFor="tax_rate_confirm" className="flex min-h-11 flex-1 cursor-pointer items-center">{t('revenueGroups.addDialog.taxRateConfirm')}</Label>
                                </div>
                            </div>
                        ) : null}
                        <div className="flex items-center gap-2">
                            <Checkbox id="is_default" name="is_default" />
                            <Label htmlFor="is_default" className="flex min-h-11 flex-1 cursor-pointer items-center">{t('revenueGroups.addDialog.defaultCheckbox')}</Label>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>{t('common:actions.cancel')}</Button>
                        <Button type="submit" disabled={createMutation.isPending || !canSubmit}>
                            {createMutation.isPending ? t('revenueGroups.addDialog.creating') : t('revenueGroups.addDialog.create')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
