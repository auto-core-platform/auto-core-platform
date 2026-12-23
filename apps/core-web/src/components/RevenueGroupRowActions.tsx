import * as React from "react"
import { useTranslation } from "react-i18next"
import { Pencil, Power } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useUpdateRevenueGroup } from "@/api/useFinance"
import type { RevenueGroup } from "@/api/types"
import { getErrorMessage } from "@/lib/error-utils"
import { Button } from "@/components/ui/button"
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { InfoHint } from "@/components/ui/info-hint"
import { DisabledReason, disabledReasonDescribedBy } from "@/components/ui/disabled-reason"
import { RevenueGroupProfileSync } from "@/components/RevenueGroupProfileSync"
import { useRevenueGroupProfileSync } from "@/components/settings/use-revenue-group-profile-sync"

type DialogProps = { group: RevenueGroup; open: boolean; onClose: () => void }

/** Edit name and account number; the tax rate is shown read-only (a new rate needs a new group). */
function EditRevenueGroupDialog({ group, open, onClose }: DialogProps) {
    const { t } = useTranslation(['settings', 'common'])
    const mutation = useUpdateRevenueGroup()
    const [name, setName] = React.useState(group.name)
    const [account, setAccount] = React.useState(group.account_number)
    const [error, setError] = React.useState<string | null>(null)
    const sync = useRevenueGroupProfileSync(group, account)
    const canSave = name.trim() !== '' && account.trim() !== '' && !sync.loading
    const saveReason = sync.loading ? t('revenueGroups.profileSync.loading') : null

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!canSave) return
        try {
            await mutation.mutateAsync({ id: group.id, name: name.trim(), account_number: account.trim() })
            const failed = await sync.save()
            if (failed.length > 0) {
                setError(t('revenueGroups.profileSync.saveFailed', { names: failed.join(', ') }))
                return
            }
            toast.success(t('revenueGroups.toast.updated'))
            onClose()
        } catch (caught: unknown) {
            setError(getErrorMessage(caught, t('revenueGroups.toast.updateFailed')))
        }
    }

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
            <DialogContent>
                <form onSubmit={handleSubmit}>
                    <DialogHeader>
                        <DialogTitle>{t('revenueGroups.editDialog.title')}</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid gap-2">
                            <Label htmlFor="edit-rg-name">{t('revenueGroups.addDialog.name')}</Label>
                            <Input id="edit-rg-name" value={name} onChange={(e) => setName(e.target.value)} required />
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="edit-rg-account">{t('revenueGroups.addDialog.accountNumber')}</Label>
                            <Input id="edit-rg-account" value={account} onChange={(e) => setAccount(e.target.value)} required />
                        </div>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <span>{t('revenueGroups.table.taxRate')}: {group.tax_rate}%</span>
                            <InfoHint label={t('revenueGroups.editDialog.taxRateHintLabel')}>
                                {t('revenueGroups.editDialog.taxRateHint')}
                            </InfoHint>
                        </div>
                        <RevenueGroupProfileSync sync={sync} />
                        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
                            {t('common:actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            className="min-h-11"
                            disabled={mutation.isPending || sync.saving || !canSave}
                            aria-describedby={disabledReasonDescribedBy('edit-rg-save-reason', saveReason)}
                        >
                            {t('revenueGroups.editDialog.save')}
                        </Button>
                    </DialogFooter>
                    <DisabledReason id="edit-rg-save-reason" reason={saveReason} className="mt-1 text-right" />
                </form>
            </DialogContent>
        </Dialog>
    )
}

/** Confirms deactivation and names the articles and margin rules that still use the group. */
function DeactivateRevenueGroupDialog({ group, open, onClose }: DialogProps) {
    const { t } = useTranslation('settings')
    const mutation = useUpdateRevenueGroup()
    const [error, setError] = React.useState<string | null>(null)

    const confirm = async () => {
        try {
            await mutation.mutateAsync({ id: group.id, is_active: false })
            toast.success(t('revenueGroups.toast.deactivated'))
            onClose()
        } catch (caught: unknown) {
            setError(getErrorMessage(caught, t('revenueGroups.toast.updateFailed')))
        }
    }

    return (
        <AlertDialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('revenueGroups.deactivate.title', { name: group.name })}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('revenueGroups.deactivate.usage', {
                            items: group.catalog_item_count,
                            rules: group.margin_rule_count,
                        })}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
                <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t('revenueGroups.deactivate.cancel')}</AlertDialogCancel>
                    {/* A plain button: AlertDialogAction would close the dialog before the result is known. */}
                    <Button className="min-h-11" disabled={mutation.isPending} onClick={confirm}>
                        {t('revenueGroups.deactivate.confirm')}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}

/** Edit and (de)activate buttons of one revenue group; renders nothing without the update right. */
export function RevenueGroupRowActions({ group }: { group: RevenueGroup }) {
    const { t } = useTranslation('settings')
    const access = useAccess()
    const [dialog, setDialog] = React.useState<'edit' | 'deactivate' | null>(null)
    const mutation = useUpdateRevenueGroup()

    if (!can(access, 'finance.revenue_group.update')) return null

    const reactivate = async () => {
        try {
            await mutation.mutateAsync({ id: group.id, is_active: true })
            toast.success(t('revenueGroups.toast.activated'))
        } catch (caught: unknown) {
            toast.error(getErrorMessage(caught, t('revenueGroups.toast.updateFailed')))
        }
    }

    return (
        <div className="flex shrink-0 items-center justify-end gap-1">
            <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11"
                aria-label={t('revenueGroups.table.editAria', { name: group.name })}
                onClick={() => setDialog('edit')}
            >
                <Pencil className="h-4 w-4" />
            </Button>
            {group.is_active ? (
                group.is_default ? null : (
                    <Button
                        variant="ghost"
                        size="icon"
                        className="min-h-11 min-w-11"
                        aria-label={t('revenueGroups.table.deactivateAria', { name: group.name })}
                        onClick={() => setDialog('deactivate')}
                    >
                        <Power className="h-4 w-4" />
                    </Button>
                )
            ) : (
                <Button variant="outline" size="sm" className="min-h-11" disabled={mutation.isPending} onClick={reactivate}>
                    {t('revenueGroups.table.activate')}
                </Button>
            )}
            {dialog === 'edit' ? <EditRevenueGroupDialog group={group} open onClose={() => setDialog(null)} /> : null}
            {dialog === 'deactivate' ? <DeactivateRevenueGroupDialog group={group} open onClose={() => setDialog(null)} /> : null}
        </div>
    )
}

/** Makes an active group the default for new articles; `fallback` shows when that is not possible. */
export function SetDefaultRevenueGroupButton({ group, fallback = null }: { group: RevenueGroup; fallback?: React.ReactNode }) {
    const { t } = useTranslation('settings')
    const access = useAccess()
    const mutation = useUpdateRevenueGroup()

    if (!group.is_active || !can(access, 'finance.revenue_group.update')) return fallback

    const setDefault = async () => {
        try {
            await mutation.mutateAsync({ id: group.id, is_default: true })
            toast.success(t('revenueGroups.toast.defaultSet'))
        } catch (caught: unknown) {
            toast.error(getErrorMessage(caught, t('revenueGroups.toast.updateFailed')))
        }
    }

    return (
        <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            aria-label={t('revenueGroups.table.setDefaultAria', { name: group.name })}
            disabled={mutation.isPending}
            onClick={setDefault}
        >
            {t('revenueGroups.table.setDefault')}
        </Button>
    )
}
