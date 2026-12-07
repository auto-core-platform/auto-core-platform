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

interface RevenueGroupTableProps {
    groups: RevenueGroup[]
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
                    <li key={group.id} className="flex items-start justify-between gap-3 p-3">
                        <div className="min-w-0 space-y-1">
                            <p className="break-words font-medium">{group.name}</p>
                            <div className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.taxRate')}: <TaxRate rate={group.tax_rate} />
                            </div>
                            <p className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.accountNumber')}:{' '}
                                <code className="rounded bg-muted px-1 py-0.5 text-xs">{group.account_number}</code>
                            </p>
                        </div>
                        {group.is_default ? (
                            <Badge variant="secondary" className="shrink-0 bg-success/15 text-success hover:bg-success/15">
                                {t('revenueGroups.table.defaultBadge')}
                            </Badge>
                        ) : null}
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
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {groups.map((group) => (
                        <TableRow key={group.id}>
                            <TableCell className="font-medium">{group.name}</TableCell>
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
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}
