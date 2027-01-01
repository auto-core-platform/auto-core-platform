import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { components } from "@/api/generated/openapi";
import { parseHttpError } from "@/lib/error-utils";
import { fetchWithAuth } from "./client";
import type { WarrantyClaimStatus } from "./types";
import { warrantyClaimOverviewKeys } from "./warranty-claims";

export type WarrantyClaimOverviewRow =
  components["schemas"]["WarrantyClaimOverviewRowDto"];
type WarrantyClaimOverviewResponse =
  components["schemas"]["WarrantyClaimOverviewResponseDto"];

async function fetchWarrantyClaimOverview(
  statuses: readonly WarrantyClaimStatus[],
  page: number,
): Promise<WarrantyClaimOverviewResponse> {
  const params = new URLSearchParams({ page: String(page) });
  if (statuses.length > 0) params.set("status", statuses.join(","));
  const response = await fetchWithAuth(
    `/api/workshop/warranty-claims?${params}`,
  );
  if (!response.ok)
    throw await parseHttpError(response, "Failed to load warranty claims");
  return response.json() as Promise<WarrantyClaimOverviewResponse>;
}

/** AUT-4231: claims of all orders of the own sites, next deadline first. An empty filter reads every status. */
export function useWarrantyClaimOverview(
  statuses: readonly WarrantyClaimStatus[],
) {
  const query = useInfiniteQuery({
    queryKey: warrantyClaimOverviewKeys.list(statuses.join(",")),
    queryFn: ({ pageParam }) => fetchWarrantyClaimOverview(statuses, pageParam),
    initialPageParam: 1,
    getNextPageParam: ({ meta }) =>
      meta.page * meta.pageSize < meta.total ? meta.page + 1 : undefined,
    // Another advisor may have changed a claim; a work list is read again when it is opened.
    staleTime: 0,
  });
  const pages = query.data?.pages;
  // By id: a claim that moved down between two reads must not be listed twice.
  const rows = useMemo(
    () => [
      ...new Map(
        pages?.flatMap((page) => page.data).map((row) => [row.id, row]),
      ).values(),
    ],
    [pages],
  );
  const { refetch, fetchNextPage } = query;
  // Blocks are counted by position: the loaded ones are read again first, so a claim that moved up is not skipped.
  const loadMore = async () => {
    await refetch();
    await fetchNextPage();
  };
  return { ...query, rows, loadMore };
}
