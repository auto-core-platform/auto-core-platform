import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { FollowUpEntry } from "./follow-up";
import { applyFollowUpToEstimateLists } from "./workshop-estimate-follow-up-cache";
import { workshopEstimateKeys } from "./workshop-estimates";

const entry = {
  id: "f1",
  outcome: "NO_ANSWER",
  status: "IN_PROGRESS",
} as FollowUpEntry;
const rows = () => [
  { version_id: "v1", follow_up: null },
  { version_id: "v2", follow_up: null },
];

describe("applyFollowUpToEstimateLists", () => {
  it("sets the entry on the row of the version in cursor and legacy list caches only", () => {
    const client = new QueryClient();
    const cursorKey = workshopEstimateKeys.cursorList({ status: "SENT" });
    const legacyKey = workshopEstimateKeys.list({ status: "SENT" } as never);
    client.setQueryData(cursorKey, {
      pages: [{ data: rows() }],
      pageParams: [undefined],
    });
    client.setQueryData(legacyKey, {
      pages: [{ data: rows(), meta: {} }],
      pageParams: [undefined],
    });
    client.setQueryData(workshopEstimateKeys.version("v1"), { id: "v1" });

    applyFollowUpToEstimateLists(client, "v1", entry);

    for (const key of [cursorKey, legacyKey]) {
      const pages = (
        client.getQueryData(key) as {
          pages: { data: { version_id: string; follow_up: unknown }[] }[];
        }
      ).pages;
      expect(pages[0].data[0].follow_up).toBe(entry);
      expect(pages[0].data[1].follow_up).toBeNull();
    }
    expect(client.getQueryData(workshopEstimateKeys.version("v1"))).toEqual({
      id: "v1",
    });
  });
});
