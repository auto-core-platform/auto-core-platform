import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithAuth } from "@/api/client";
import { useWorkshopPickShortages } from "@/api/workshop";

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

describe("useWorkshopPickShortages (AUT-2748)", () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset();
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      json: async () => ({ shortageOrderIds: ["o-1"] }),
    } as Response);
  });

  it("sends no request when the member lacks workshop.parts.pick (ACCOUNTING)", () => {
    renderHook(() => useWorkshopPickShortages(["o-1"], false), { wrapper });
    expect(fetchWithAuth).not.toHaveBeenCalled();
  });

  it("requests the shortages when allowed", async () => {
    const { result } = renderHook(
      () => useWorkshopPickShortages(["o-1"], true),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.data).toEqual({ shortageOrderIds: ["o-1"] }),
    );
    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
  });
});
