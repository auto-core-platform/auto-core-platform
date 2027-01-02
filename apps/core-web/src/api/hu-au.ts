import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { components } from "./generated/openapi";
import { fetchJsonWithAuth } from "./api-error";
import { vehicleKeys } from "./vehicles";

/** AUT-4309: imported SERVICE dates that are really German HU/AU dates. */
export type HuAuServiceDate = components["schemas"]["HuAuServiceDateDto"];
type HuAuServiceDates = components["schemas"]["HuAuServiceDatesResponseDto"];
type ConvertResult =
  components["schemas"]["ConvertHuAuServiceDatesResponseDto"];

const huAuServiceDatesKey = (search: string) =>
  [...vehicleKeys.all, "huAuServiceDates", search] as const;

/** The preview of the dates that can be converted, at most 500 rows of `total`. */
export function useHuAuServiceDates(search: string) {
  return useQuery({
    queryKey: huAuServiceDatesKey(search),
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<HuAuServiceDates>(
        `/api/vehicles/hu-au/service-dates?${new URLSearchParams(search ? { search } : {}).toString()}`,
        "Failed to load the service dates",
        { signal },
      ),
    placeholderData: keepPreviousData,
  });
}

/** Converts the picked dates; the due list, vehicles and preview are read again. */
export function useConvertHuAuServiceDates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...vehicleKeys.all, "huAuConvert"],
    mutationFn: (noticeIds: string[]) =>
      fetchJsonWithAuth<ConvertResult>(
        "/api/vehicles/hu-au/service-dates/convert",
        "Failed to convert the service dates",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notice_ids: noticeIds }),
        },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: vehicleKeys.all }),
  });
}
