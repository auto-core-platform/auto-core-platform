import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import type { WarrantyClaimStatus } from "@/api/types";
import { useCreateWarrantyClaim, useWarrantyClaim, useWarrantyClaims } from "@/api/warranty-claims";
import { useWorkshopOrder } from "@/api/workshop";
import { useActionAccess } from "@/features/actions/use-action-access";
import {
  CreateWarrantyClaimDialog,
  type CreateWarrantyClaimValues,
} from "@/features/workshop/warranty-claims/CreateWarrantyClaimDialog";
import { CreateWarrantyClaimButton } from "@/features/workshop/warranty-claims/CreateWarrantyClaimButton";
import { WARRANTY_CLAIM_SEARCH_PARAM } from "@/features/actions/warranty-claim-actions";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { CardSkeleton, DetailSkeleton } from "@/components/ui/skeleton-presets";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WarrantyClaimEditor } from "@/features/workshop/warranty-claims/WarrantyClaimEditor";
import { WarrantyClaimList } from "@/features/workshop/warranty-claims/WarrantyClaimList";
import {
  WARRANTY_CLAIM_STATUS_FILTER_VALUES,
  warrantyClaimStatusFilterOptions,
  linesClaimedElsewhere,
} from "@/features/workshop/warranty-claims/warranty-claim-form";
import { getErrorMessage } from "@/lib/error-utils";

const STATUS_PARAM = "status";
const CLAIM_PARAM = WARRANTY_CLAIM_SEARCH_PARAM;

export function WorkshopOrderWarrantyClaims() {
  const { t } = useTranslation("workshop");
  const { id = "" } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const orderQuery = useWorkshopOrder(id);
  const order = orderQuery.data;
  const claimsQuery = useWarrantyClaims(id);
  const createClaim = useCreateWarrantyClaim();

  const statusParam = searchParams.get(STATUS_PARAM);
  const statusFilterOptions = warrantyClaimStatusFilterOptions();
  const statusFilter: WarrantyClaimStatus | "all" = WARRANTY_CLAIM_STATUS_FILTER_VALUES.some(
    (value) => value === statusParam,
  )
    ? (statusParam as WarrantyClaimStatus | "all")
    : "all";

  const allClaims = claimsQuery.data?.data ?? [];
  const visibleClaims =
    statusFilter === "all" ? allClaims : allClaims.filter((claim) => claim.status === statusFilter);
  const requestedClaimId = searchParams.get(CLAIM_PARAM);
  const activeClaimId =
    visibleClaims.find((claim) => claim.id === requestedClaimId)?.id ?? visibleClaims[0]?.id ?? null;
  const activeClaimQuery = useWarrantyClaim(id, activeClaimId);

  const lineClaimedElsewhere = linesClaimedElsewhere(allClaims, activeClaimId);

  const updateSearchParams = (updates: Record<string, string | null>) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(updates)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  };

  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const [createOpen, setCreateOpen] = useState(false);
  const [createDialogKey, setCreateDialogKey] = useState(0);
  const openCreateDialog = () => {
    setCreateDialogKey((key) => key + 1);
    setCreateOpen(true);
  };

  const handleCreate = async (values: CreateWarrantyClaimValues) => {
    try {
      const created = await createClaim.mutateAsync({ orderId: id, payload: values });
      if (isMounted.current) {
        setCreateOpen(false);
        updateSearchParams({ [STATUS_PARAM]: null, [CLAIM_PARAM]: created.id });
      }
      toast.success(t("warrantyClaimsPage.created"));
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("warrantyClaimsPage.createFailed")));
    }
  };

  const access = useActionAccess();

  if (orderQuery.isLoading) {
    return <DetailSkeleton label={t("orderDetail.loading")} />;
  }

  if (!order) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>{t("orderDetail.notFoundTitle")}</EmptyTitle>
          <EmptyDescription>{t("orderDetail.notFoundDescription")}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild className="max-md:min-h-11">
            <Link to="/workshop/orders">{t("orderDetail.backToOrders")}</Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  const vehicleName = [order.vehicle?.make, order.vehicle?.model].filter(Boolean).join(" ");

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        breadcrumbs={
          <Link
            to={`/workshop/orders/${id}`}
            className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground md:min-h-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {t("warrantyClaimsPage.backToOrder")}
          </Link>
        }
        title={t("warrantyClaimsPage.title")}
        description={t("warrantyClaimsPage.orderMeta", {
          orderNumber: order.order_number,
          vehicle: vehicleName ? ` · ${vehicleName}` : "",
        })}
        actions={
          <CreateWarrantyClaimButton
            order={order}
            access={access}
            pending={createClaim.isPending}
            onCreate={openCreateDialog}
          />
        }
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <Select
            value={statusFilter}
            onValueChange={(value) =>
              updateSearchParams({
                [STATUS_PARAM]: value === "all" ? null : value,
                [CLAIM_PARAM]: null,
              })
            }
          >
            <SelectTrigger aria-label={t("warrantyClaimsPage.filterAria")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {statusFilterOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {claimsQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(claimsQuery.error, t("warrantyClaimsPage.loadError"))}
            </p>
          ) : claimsQuery.isLoading ? (
            <div role="status" aria-busy="true">
              <span className="sr-only">{t("warrantyClaimsPage.loading")}</span>
              <CardSkeleton />
            </div>
          ) : allClaims.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-4">
              <p className="text-sm text-muted-foreground">{t("warrantyClaimsPage.emptyText")}</p>
              <CreateWarrantyClaimButton
                secondary
                order={order}
                access={access}
                pending={createClaim.isPending}
                onCreate={openCreateDialog}
              />
            </div>
          ) : (
            <WarrantyClaimList
              claims={visibleClaims}
              activeClaimId={activeClaimId}
              onSelect={(claimId) => updateSearchParams({ [CLAIM_PARAM]: claimId })}
            />
          )}
        </div>

        <div className="lg:col-span-2">
          {activeClaimQuery.data ? (
            <WarrantyClaimEditor
              key={`${activeClaimQuery.data.id}:${activeClaimQuery.data.status}`}
              orderId={id}
              orderNumber={order.order_number}
              claim={activeClaimQuery.data}
              tasks={order.tasks ?? []}
              lineClaimedElsewhere={lineClaimedElsewhere}
              access={access}
            />
          ) : activeClaimQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(activeClaimQuery.error, t("warrantyClaimsPage.claimLoadError"))}
            </p>
          ) : null}
        </div>
      </div>
      <CreateWarrantyClaimDialog
        key={createDialogKey}
        open={createOpen}
        isSubmitting={createClaim.isPending}
        onOpenChange={setCreateOpen}
        onCreate={(values) => void handleCreate(values)}
      />
    </div>
  );
}

export default WorkshopOrderWarrantyClaims;
