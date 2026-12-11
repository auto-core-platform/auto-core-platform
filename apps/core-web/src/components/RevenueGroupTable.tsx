import { useTranslation } from "react-i18next"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import type { RevenueGroup } from "@/api/types"
import { useIsMobile } from "@/hooks/use-mobile"
import { isInvalidTaxRate } from "@/components/revenue-group-tax-rate"
import { RevenueGroupRowActions } from "@/components/RevenueGroupRowActions"

interface RevenueGroupTableProps {
    groups: RevenueGroup[]
}

function InactiveBadge({ group }: { group: RevenueGroup }) {
    const { t } = useTranslation('settings')
    if (group.is_active) return null
    return <Badge variant="outline" className="ml-2">{t('revenueGroups.table.inactiveBadge')}</Badge>
}

function TaxRate({ rate }: { rate: number | string }) {
    const { t } = useTranslation('settings')
    if (!isInvalidTaxRate(rate)) return <>{rate}%</>
    return (
        <span className="text-destructive">
            {rate}% <Badge variant="destructive">{t('revenueGroups.table.invalidRate')}</Badge>
        </span>
    )
}

export function RevenueGroupTable({ groups }: RevenueGroupTableProps) {
    const { t } = useTranslation('settings')
    const isMobile = useIsMobile()

    if (isMobile) {
        // Four columns do not fit a phone: one row per group, the table stays for larger screens.
        return (
            <ul className="divide-y rounded-md border">
                {groups.map((group) => (
                    <li key={group.id} className={`flex items-start justify-between gap-3 p-3 ${group.is_active ? '' : 'opacity-70'}`}>
                        <div className="min-w-0 space-y-1">
                            <p className="break-words font-medium">{group.name}<InactiveBadge group={group} /></p>
                            <div className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.taxRate')}: <TaxRate rate={group.tax_rate} />
                            </div>
                            <p className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.accountNumber')}:{' '}
                                <code className="rounded bg-muted px-1 py-0.5 text-xs">{group.account_number}</code>
                            </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                            {group.is_default ? (
                                <Badge variant="secondary" className="bg-success/15 text-success hover:bg-success/15">
                                    {t('revenueGroups.table.defaultBadge')}
                                </Badge>
                            ) : null}
                            <RevenueGroupRowActions group={group} />
                        </div>
                    </li>
                ))}
            </ul>
        )
    }

    return (
        <div className="border rounded-md">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>{t('revenueGroups.table.name')}</TableHead>
                        <TableHead>{t('revenueGroups.table.taxRate')}</TableHead>
                        <TableHead>{t('revenueGroups.table.accountNumber')}</TableHead>
                        <TableHead className="text-right">{t('revenueGroups.table.default')}</TableHead>
                        <TableHead className="w-0"><span className="sr-only">{t('revenueGroups.table.actions')}</span></TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {groups.map((group) => (
                        <TableRow key={group.id} className={group.is_active ? undefined : 'text-muted-foreground'}>
                            <TableCell className="font-medium">{group.name}<InactiveBadge group={group} /></TableCell>
                            <TableCell><TaxRate rate={group.tax_rate} /></TableCell>
                            <TableCell>
                                <code className="bg-muted px-1 py-0.5 rounded text-xs">
                                    {group.account_number}
                                </code>
                            </TableCell>
                            <TableCell className="text-right">
                                {group.is_default ? (
                                    <Badge variant="secondary" className="bg-success/15 text-success hover:bg-success/15">
                                        {t('revenueGroups.table.defaultBadge')}
                                    </Badge>
                                ) : (
                                    <span className="text-muted-foreground">-</span>
                                )}
                            </TableCell>
                            <TableCell className="text-right"><RevenueGroupRowActions group={group} /></TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}
