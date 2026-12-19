import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/access/access";
import { accessForRole } from "@/access/test-access";
import { fetchWithAuth } from "@/api/client";
import { useTeamLeave } from "@/api/hr";

const mocks = vi.hoisted(() => ({ access: null as unknown as Access }));
vi.mock("@/access/use-access", () => ({ useAccess: () => mocks.access }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  fetchWithAuth: vi.fn(),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useTeamLeave (AUT-2748)", () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset();
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response);
  });

  it("sends no GET /api/hr/leave for ACCOUNTING", () => {
    mocks.access = accessForRole("ACCOUNTING");
    renderHook(() => useTeamLeave("2026-12-01", "2026-12-31"), { wrapper });
    expect(fetchWithAuth).not.toHaveBeenCalled();
  });

  it("requests the team leave for OWNER", async () => {
    mocks.access = accessForRole("OWNER");
    renderHook(() => useTeamLeave("2026-12-01", "2026-12-31"), { wrapper });
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(1));
  });
});
