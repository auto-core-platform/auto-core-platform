import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { useAccess } from "@/access/use-access";
import { canFollowUpEstimate } from "@/features/actions/action-role-predicates";
import type { EstimateListRow } from "@/features/actions/estimate-row-actions";
import { FollowUpDialog } from "@/components/follow-up/FollowUpDialog";
import { useWorkshopEstimateListState } from "@/api/workshop-estimate-list";
import { DataTable } from "@/components/data-table/DataTable";
import { DataTablePaginationHidden } from "@/components/data-table/data-table-pagination";
import { PageHeader } from "@/components/layout/PageHeader";
import { WorkshopEstimateListFilters } from "@/components/workshop/WorkshopEstimateListFilters";
import {
  EstimateListLoadError,
  EstimateListLoadMore,
} from "@/components/workshop/WorkshopEstimateListStatus";
import {
  parseEstimateListView,
  writeEstimateListView,
  type EstimateListView,
} from "@/features/workshop/workshop-estimate-list-filters";
import { useDataTableQuery } from "@/hooks/useDataTableQuery";
import { createEstimateListColumns } from "./estimate-list-columns";
import { useEstimateListRowBehaviour } from "./useEstimateListRowBehaviour";

export default function WorkshopEstimateList() {
  const { t } = useTranslation("workshop");
  const [searchParams, setSearchParams] = useSearchParams();
  const view = useMemo(
    () => parseEstimateListView(searchParams),
    [searchParams],
  );
  const updateView = useCallback(
    (patch: Partial<EstimateListView>) =>
      setSearchParams(
        (prev) =>
          writeEstimateListView(prev, {
            ...parseEstimateListView(prev),
            ...patch,
          }),
        {
          replace: true,
        },
      ),
    [setSearchParams],
  );

  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  });
  const list = useWorkshopEstimateListState(view, queryParams);
  const rowBehaviour = useEstimateListRowBehaviour(list.rows);
  const hideStatusColumn = view.showOlder || view.status !== "ALL";
  const canFollowUp = canFollowUpEstimate(useAccess());
  const [followUpRow, setFollowUpRow] = useState<EstimateListRow | null>(null);
  const columns = useMemo(
    () =>
      createEstimateListColumns(t, {
        hideStatusColumn,
        canFollowUp,
        onFollowUp: setFollowUpRow,
      }),
    [hideStatusColumn, canFollowUp, t],
  );

  return (
    <>
      <PageHeader title={t("estimateList.title")} />
      <div className="space-y-4">
        <WorkshopEstimateListFilters view={view} onChange={updateView} />
        <EstimateListBody
          list={list}
          columns={columns}
          searchPlaceholder={t("estimateList.searchPlaceholder")}
          emptyMessage={t("estimateList.empty")}
          hasPartialFilter={Boolean(
            queryParams.search || queryParams.sortField,
          )}
          rowBehaviour={rowBehaviour}
          tableState={tableState}
        />
      </div>
      {followUpRow ? (
        <FollowUpDialog
          subjectType="ESTIMATE_VERSION"
          subjectId={followUpRow.version_id}
          caseLabel={followUpRow.estimate_number}
          open
          onOpenChange={(open) => {
            if (!open) setFollowUpRow(null);
          }}
        />
      ) : null}
    </>
  );
}

function EstimateListBody({
  list,
  columns,
  searchPlaceholder,
  emptyMessage,
  hasPartialFilter,
  rowBehaviour,
  tableState,
}: {
  list: ReturnType<typeof useWorkshopEstimateListState>;
  columns: ReturnType<typeof createEstimateListColumns>;
  searchPlaceholder: string;
  emptyMessage: string;
  hasPartialFilter: boolean;
  rowBehaviour: ReturnType<typeof useEstimateListRowBehaviour>;
  tableState: Omit<ReturnType<typeof useDataTableQuery>, "queryParams">;
}) {
  const table = (
    <DataTable
      columns={columns}
      data={list.rows}
      {...(list.infinite ? list.tableProps : { isLoading: list.isLoading })}
      enableCsvExport={false}
      searchPlaceholder={searchPlaceholder}
      emptyState={list.isError ? undefined : { message: emptyMessage }}
      rowBehaviour={rowBehaviour}
      {...tableState}
    />
  );

  if (list.infinite) {
    return table;
  }

  return (
    <>
      {list.isError ? <EstimateListLoadError error={list.error} /> : null}
      <DataTablePaginationHidden>{table}</DataTablePaginationHidden>
      {list.hasNextPage ? (
        <EstimateListLoadMore
          isLoading={list.isFetchingNextPage}
          isPartialView={hasPartialFilter}
          onLoadMore={() => void list.fetchNextPage()}
        />
      ) : null}
    </>
  );
}
