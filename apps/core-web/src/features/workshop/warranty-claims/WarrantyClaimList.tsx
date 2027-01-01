import { useTranslation } from 'react-i18next'
import type { WarrantyClaim } from "@/api/types";
import { StatusBadge } from "@/components/status/StatusBadge";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatEur, warrantyClaimTypeLabel } from "./warranty-claim-form";
import { ClaimDifference } from "./ClaimDifference";
import { claimStatusKey, partialApproval } from "./claim-billing";

type WarrantyClaimListProps = {
  claims: WarrantyClaim[];
  activeClaimId: string | null;
  onSelect: (claimId: string) => void;
};

function formatDay(iso: string): string {
  return formatDate(iso);
}

export function WarrantyClaimList({ claims, activeClaimId, onSelect }: WarrantyClaimListProps) {
  const { t } = useTranslation('workshop')

  if (claims.length === 0) {
    return null;
  }

  return (
    <ul aria-label={t('warranty.list.aria')} className="divide-y rounded-lg border bg-card">
      {claims.map((claim) => {
        const isActive = claim.id === activeClaimId;
        return (
          <li key={claim.id}>
            <button
              type="button"
              onClick={() => onSelect(claim.id)}
              aria-current={isActive ? "true" : undefined}
              className={cn(
                "flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-muted/50",
                isActive && "bg-muted",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">{warrantyClaimTypeLabel(claim.type)}</span>
                <StatusBadge status={claimStatusKey(claim)} />
              </span>
              <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                {!partialApproval(claim) && <span className="tabular-nums">{formatEur(claim.claimedAmountNet)}</span>}
                <span>{t('warranty.list.updated', { date: formatDay(claim.updatedAt) })}</span>
              </span>
              <ClaimDifference claim={claim} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
