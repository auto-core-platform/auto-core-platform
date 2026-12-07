import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { pushKeys } from "@/api/push";
import { usePushThisDevice } from "./use-push-this-device";

vi.mock("./push-device", () => ({
  getPushSupport: () => "ready",
  getNotificationPermission: () => "default",
  getStoredDeviceId: () => null,
  enablePushOnThisDevice: vi.fn().mockResolvedValue({ id: "device-1" }),
  disablePushOnThisDevice: vi.fn().mockResolvedValue(undefined),
}));

describe("usePushThisDevice (AUT-2212)", () => {
  it("refetches devices and preferences after enabling, so the mechanic default events show up", async () => {
    const client = new QueryClient();
    client.setQueryData(pushKeys.preferences(), {
      enabledEvents: [],
      quietStartMin: null,
      quietEndMin: null,
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePushThisDevice(), { wrapper });

    await act(() => result.current.enable());

    expect(invalidate).toHaveBeenCalledWith({ queryKey: pushKeys.devices() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: pushKeys.preferences(),
    });
    expect(client.getQueryState(pushKeys.preferences())?.isInvalidated).toBe(
      true,
    );
  });
});
