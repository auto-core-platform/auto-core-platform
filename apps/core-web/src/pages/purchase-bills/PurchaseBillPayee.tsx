import { useQuery } from '@tanstack/react-query'
import { Copy, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useVendorBankHistory, vendorDetailQuery } from '@/api/vendors'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { canManageVendorBank } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { formatIban } from '@/pages/vendors/vendor-bank'
import { recentIbanChange } from './purchase-payee'

type Field = 'recipient' | 'iban' | 'reference'

/** One value of the transfer, with a copy button when `copy` is set. */
function PayeeRow({ field, label, value, copy }: { field: Field; label: string; value: string; copy?: string }) {
    const { t } = useTranslation('finance')

    const write = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text)
            toast.success(t('purchaseBills.payment.payee.copied', { field: label }))
        } catch {
            toast.error(t('purchaseBills.payment.payee.copyFailed'))
        }
    }

    return (
        <div className="flex items-center gap-2">
            <dl className="min-w-0 flex-1">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words text-sm font-medium" data-testid={`payee-${field}`}>
                    {value}
                </dd>
            </dl>
            {copy ? (
                // Plain button: copying is a utility, not an entity action of the Cmd+K registry.
                <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'outline', size: 'icon' }), 'min-h-11 min-w-11 shrink-0')}
                    aria-label={t('purchaseBills.payment.payee.copy', { field: label })}
                    onClick={() => void write(copy)}
                >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                </button>
            ) : null}
        </div>
    )
}

/** Yellow hint when the IBAN was entered or changed in the last 30 days; says so when the history is unavailable. */
function IbanChangeWarning({ vendorId }: { vendorId: string }) {
    const { t } = useTranslation('finance')
    const history = useVendorBankHistory(vendorId, { fresh: true })
    if (history.isError) {
        return (
            <p role="alert" className="text-sm text-destructive">
                {t('purchaseBills.payment.payee.historyFailed')}
            </p>
        )
    }
    const change = recentIbanChange(history.data ?? [])
    if (!change) return null
    const who = { date: formatDate(change.occurredAt), actor: change.actorEmail ?? t('vendors.detail.bank.unknownActor') }
    return (
        <Alert className="border-warning/30 bg-warning/10 text-warning [&>svg]:text-warning">
            <TriangleAlert className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
                {change.oldValue === null
                    ? t('purchaseBills.payment.payee.ibanAdded', who)
                    : t('purchaseBills.payment.payee.ibanChanged', who)}
            </AlertDescription>
        </Alert>
    )
}

/**
 * Recipient, IBAN and reference for the bank transfer (AUT-3703). Read fresh each time it is shown, so an old cached
 * IBAN is never offered for copying. The API masks the IBAN without `vendor.bank.manage`; then there is no copy button.
 */
export function PurchaseBillPayee({ vendorId, reference }: { vendorId: string; reference: string }) {
    const { t } = useTranslation('finance')
    const maySeeBank = canManageVendorBank(useAccess())
    const vendor = useQuery({ ...vendorDetailQuery(vendorId), staleTime: 0, refetchOnMount: 'always' })

    if (!vendor.isFetchedAfterMount) {
        return <p className="text-sm text-muted-foreground">{t('purchaseBills.payment.payee.loading')}</p>
    }
    if (vendor.isError || !vendor.data) {
        return (
            <p role="alert" className="text-sm text-destructive">
                {t('purchaseBills.payment.payee.loadFailed')}
            </p>
        )
    }
    const { name, iban } = vendor.data
    return (
        <section className="space-y-2 rounded-lg border p-3" aria-label={t('purchaseBills.payment.payee.title')}>
            {iban ? <IbanChangeWarning vendorId={vendorId} /> : null}
            <PayeeRow field="recipient" label={t('purchaseBills.payment.payee.recipient')} value={name} copy={name} />
            {iban ? (
                <PayeeRow field="iban" label={t('purchaseBills.payment.payee.iban')} value={formatIban(iban)} copy={maySeeBank ? iban : undefined} />
            ) : (
                <p className="text-sm">
                    {t('purchaseBills.payment.payee.noIban')}{' '}
                    <Link to={`/vendors/${vendorId}`} className="inline-flex min-h-11 items-center font-medium text-primary underline">
                        {t('purchaseBills.payment.payee.openVendor')}
                    </Link>
                </p>
            )}
            <PayeeRow field="reference" label={t('purchaseBills.payment.payee.reference')} value={reference} copy={reference} />
        </section>
    )
}
