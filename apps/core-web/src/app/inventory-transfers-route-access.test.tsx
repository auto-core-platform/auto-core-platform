import * as React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RequirePermission } from "@/access/RequirePermission";
import { accessForRole } from "@/access/test-access";
import type { Access } from "@/access/access";
import { NAV_GROUPS } from "@/components/navigation/nav-config";

const mocks = vi.hoisted(() => ({
  access: null as unknown as Access,
  request: vi.fn(),
}));

vi.mock("@/access/use-access", () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function PageStub({ url }: { url: string }) {
  React.useEffect(() => {
    mocks.request(url);
  }, [url]);
  return <p>page</p>;
}

const CASES = [
  { navId: "inventory", permission: "stock.read", url: "/api/inventory" },
  {
    navId: "stock-transfers",
    permission: "stock.transfer.read",
    url: "/api/stock-transfers",
  },
] as const;

describe.each(CASES)(
  "$navId route access (AUT-2748)",
  ({ navId, permission, url }) => {
    it("shows no-access for ACCOUNTING without any request", () => {
      mocks.request.mockClear();
      mocks.access = accessForRole("ACCOUNTING");
      render(
        <RequirePermission anyOf={[permission]}>
          <PageStub url={url} />
        </RequirePermission>,
      );
      expect(screen.queryByText("page")).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("access.none");
      expect(mocks.request).not.toHaveBeenCalled();
    });

    it.each(["OWNER", "ADMIN", "SALES", "DEMO"] as const)(
      "renders the page for %s",
      (role) => {
        mocks.access = accessForRole(role);
        render(
          <RequirePermission anyOf={[permission]}>
            <PageStub url={url} />
          </RequirePermission>,
        );
        expect(screen.getByText("page")).toBeInTheDocument();
      },
    );

    it("menu entry follows the same permission", () => {
      const item = NAV_GROUPS.flatMap((group) => group.items).find(
        (entry) => entry.id === navId,
      );
      expect(
        item?.isVisible?.({ access: accessForRole("ACCOUNTING") } as never),
      ).toBe(false);
      expect(
        item?.isVisible?.({ access: accessForRole("SALES") } as never),
      ).toBe(true);
    });
  },
);
