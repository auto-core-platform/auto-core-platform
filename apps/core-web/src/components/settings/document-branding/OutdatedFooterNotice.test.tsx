import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { accessForRole } from "@/access/test-access";
import type { LegalEntityRecord } from "@/api/site-admin";
import { changeUiLanguage } from "@/lib/i18n";
import deSettings from "../../../../../../locales/de/settings.json";
import enSettings from "../../../../../../locales/en/settings.json";
import { OutdatedFooterNotice } from "./OutdatedFooterNotice";
import { useReloadAfterFooterUpdate } from "./use-reload-after-footer-update";

const server = vi.hoisted(() => ({
  outdated: true,
  updateStatus: 200,
  calls: [] as string[],
}));

vi.mock("@/access/use-access", () => ({
  useAccess: () => accessForRole("ADMIN"),
}));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  fetchWithAuth: vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    server.calls.push(`${method} ${url}`);
    if (method === "POST") {
      if (server.updateStatus === 200) server.outdated = false;
      return new Response(JSON.stringify({ revision: 3 }), {
        status: server.updateStatus,
      });
    }
    return new Response(JSON.stringify({ outdated: server.outdated }));
  }),
}));

const entity = {
  id: "entity-1",
  name: "Example GmbH",
  address_street: "Neue Straße 5",
} as LegalEntityRecord;
const copy = deSettings.documentBranding.footerStale;
const reload = vi.fn();

function Form({ onAdjust }: { onAdjust?: () => void }) {
  useReloadAfterFooterUpdate(entity.id, reload);
  return <OutdatedFooterNotice entity={entity} onAdjust={onAdjust} />;
}

function renderNotice(onAdjust?: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Form onAdjust={onAdjust} />
    </QueryClientProvider>,
  );
}

afterEach(async () => {
  cleanup();
  server.outdated = true;
  server.updateStatus = 200;
  server.calls = [];
  reload.mockReset();
  await changeUiLanguage("de");
});

describe("OutdatedFooterNotice", () => {
  it("shows the hint on a fresh page whenever the server reports old details", async () => {
    renderNotice();

    expect(await screen.findByText(copy.message)).toBeTruthy();
    expect(screen.getByRole("button", { name: copy.replace })).toBeTruthy();
    expect(screen.queryByRole("button", { name: copy.action })).toBeNull();
    expect(server.calls).toEqual([
      "GET /api/legal-entities/entity-1/document-branding/footer-status",
    ]);
  });

  it("shows nothing for a current footer", async () => {
    server.outdated = false;
    renderNotice();

    await waitFor(() => expect(server.calls).toHaveLength(1));
    expect(screen.queryByTestId("brand-footer-stale-hint")).toBeNull();
  });

  it("replaces with one click, hides the hint and reloads the branding form", async () => {
    renderNotice();

    fireEvent.click(await screen.findByRole("button", { name: copy.replace }));

    await waitFor(() =>
      expect(screen.queryByTestId("brand-footer-stale-hint")).toBeNull(),
    );
    expect(server.calls).toContain(
      "POST /api/legal-entities/entity-1/document-branding/footer-update",
    );
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it("keeps the hint and reports a failed replacement", async () => {
    server.updateStatus = 500;
    renderNotice();

    fireEvent.click(await screen.findByRole("button", { name: copy.replace }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(copy.message)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("offers the jump to the field only where it is given", async () => {
    const onAdjust = vi.fn();
    renderNotice(onAdjust);

    fireEvent.click(await screen.findByRole("button", { name: copy.action }));

    expect(onAdjust).toHaveBeenCalledOnce();
  });

  it("speaks English", async () => {
    await changeUiLanguage("en");
    renderNotice();

    const hint = await screen.findByTestId("brand-footer-stale-hint");
    const english = enSettings.documentBranding.footerStale;
    expect(hint.textContent).toBe(`${english.message}${english.replace}`);
  });
});
