import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DOCUMENT_BRAND_THEME,
  type DocumentBrandProfile,
  type DocumentBrandTheme,
} from "@/api/document-branding";
import type { LegalEntityRecord } from "@/api/site-admin";
import deCommon from "../../../../../../locales/de/common.json";
import deSettings from "../../../../../../locales/de/settings.json";
import { DocumentBrandingSettings } from "./DocumentBrandingSettings";

/**
 * Runs the form with its real queries, mutations and autosave against a fake branding API, so the order and the
 * content of the requests are covered. `DocumentBrandingSettings.test.tsx` mocks these hooks.
 */

const branding = deSettings.documentBranding;
const footerLabel = new RegExp(branding.fields.footerText.split(" (")[0]);
const AUTOSAVE_MS = 750;

type RecordedRequest = { call: string; body: Record<string, unknown> | null };

const server = vi.hoisted(() => ({
  requests: [] as RecordedRequest[],
  respond: (_call: string, _body: Record<string, unknown> | null): unknown => null,
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), message: vi.fn(), success: vi.fn() },
}));

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/client")>()),
  fetchWithAuth: async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url.replace("/api/legal-entities/", "").replace("/document-branding", "")}`;
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    server.requests.push({ call, body });
    const result = await server.respond(call, body);
    return result instanceof Response ? result : Response.json(result);
  },
}));

vi.mock("./LetterheadSourceAsset", () => ({ LetterheadSourceAsset: () => null }));

vi.mock("./LetterheadImport", () => ({
  LetterheadImport: ({
    onApply,
  }: {
    onApply: (proposal: DocumentBrandTheme, extractionId: string) => Promise<void>;
  }) => (
    <button
      type="button"
      onClick={() =>
        void onApply(
          { ...DEFAULT_DOCUMENT_BRAND_THEME, footerText: "proposed" },
          "extraction-1",
        )
      }
    >
      apply-proposal
    </button>
  ),
}));

const activeTheme: DocumentBrandTheme = {
  ...DEFAULT_DOCUMENT_BRAND_THEME,
  footerText: "active-footer",
};

function profileWith(overrides: Partial<DocumentBrandProfile> = {}): DocumentBrandProfile {
  const upload = { maxBytes: 2 * 1024 * 1024, requirementLabel: "" };
  return {
    revision: 4,
    activeRevision: 3,
    activeTheme,
    draftTheme: null,
    confirmedAt: null,
    confirmedByUserId: null,
    capabilities: {
      extractionAvailable: true,
      theme: { decorativeTextMaxCodePoints: 120 },
      uploads: {
        logo: { ...upload, mimeTypes: ["image/png"], accept: "image/png,.png" },
        source: { ...upload, mimeTypes: ["image/png"], accept: "image/png,.png" },
      },
    },
    draftSourceAssetId: null,
    draftSourceAsset: null,
    ...overrides,
  };
}

/** Answers like the API: every write raises the revision by one. */
function brandingApi(profiles: Record<string, DocumentBrandProfile>) {
  return (call: string, body: Record<string, unknown> | null): unknown => {
    const [method, path] = call.split(" ");
    const [entityId, action = ""] = path.split(/\/(.*)/);
    const current = profiles[entityId];
    if (method === "GET" && action === "") return current;
    if (method === "GET") {
      return { id: "logo-1", state: "READY", originalFilename: "logo.png" };
    }
    if (action === "assets") return { id: "logo-1", state: "QUARANTINED" };
    if (action === "preview") {
      return { pdfBase64: btoa("%PDF-1.4"), warnings: [], themeHash: "hash" };
    }
    const revision = current.revision + 1;
    if (action === "draft" && method === "PUT") {
      profiles[entityId] = {
        ...current,
        revision,
        draftTheme: body?.theme as DocumentBrandTheme,
      };
    } else if (action.startsWith("draft")) {
      profiles[entityId] = { ...current, revision, draftTheme: null };
    } else {
      profiles[entityId] = {
        ...current,
        revision,
        draftTheme: null,
        activeTheme:
          action === "reset"
            ? DEFAULT_DOCUMENT_BRAND_THEME
            : (current.draftTheme ?? current.activeTheme),
      };
    }
    return profiles[entityId];
  };
}

const entity = {
  id: "entity-1",
  name: "Example GmbH",
  country_iso: "AT",
  is_active: true,
} as LegalEntityRecord;
const otherEntity = { ...entity, id: "entity-2" };

/** Lets answered requests, query notifications and timers up to `ms` run. */
async function advance(ms = 20) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderForm() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let setShownEntity: (next: LegalEntityRecord) => void = () => {};
  function Page() {
    const [shownEntity, setEntity] = useState(entity);
    setShownEntity = setEntity;
    return <DocumentBrandingSettings entity={shownEntity} />;
  }
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
  await advance();
  return { showEntity: (next: LegalEntityRecord) => setShownEntity(next) };
}

const footerInput = () => screen.getByLabelText<HTMLInputElement>(footerLabel);
const typeFooter = (value: string) =>
  fireEvent.change(footerInput(), { target: { value } });
const clickButton = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const writes = () => server.requests.filter(({ call }) => !call.startsWith("GET "));

beforeEach(() => {
  vi.useFakeTimers();
  server.requests = [];
  server.respond = brandingApi({
    "entity-1": profileWith(),
    "entity-2": profileWith({
      revision: 20,
      activeTheme: { ...activeTheme, footerText: "other-footer" },
    }),
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  // jsdom has no object URLs, which the PDF preview frame needs.
  Object.assign(URL, { createObjectURL: () => "blob:sample", revokeObjectURL: () => {} });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.message).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("DocumentBrandingSettings requests", () => {
  it("autosaves the latest edit once and builds the next save on the new revision", async () => {
    await renderForm();
    const input = footerInput();
    typeFooter("a");
    typeFooter("ab");
    await advance(AUTOSAVE_MS + 20);
    typeFooter("abc");
    await advance(AUTOSAVE_MS + 20);

    expect(writes()).toEqual([
      {
        call: "PUT entity-1/draft",
        body: { expectedRevision: 4, theme: { ...activeTheme, footerText: "ab" } },
      },
      {
        call: "PUT entity-1/draft",
        body: { expectedRevision: 5, theme: { ...activeTheme, footerText: "abc" } },
      },
    ]);
    expect(footerInput()).toBe(input);
    expect(screen.getByText(deCommon.documentSave.saved)).toBeTruthy();
  });

  it("stores unsaved edits before confirming and does not autosave them again", async () => {
    await renderForm();
    typeFooter("confirmed-footer");
    clickButton(branding.actions.confirm);
    await advance(AUTOSAVE_MS + 20);

    expect(writes()).toEqual([
      {
        call: "PUT entity-1/draft",
        body: {
          expectedRevision: 4,
          theme: { ...activeTheme, footerText: "confirmed-footer" },
        },
      },
      { call: "POST entity-1/confirm", body: { expectedRevision: 5 } },
    ]);
    expect(toast.success).toHaveBeenCalledWith(branding.toast.confirmed);
    expect(footerInput().value).toBe("confirmed-footer");
  });

  it("discards the draft and drops the edit that was waiting for the autosave", async () => {
    server.respond = brandingApi({
      "entity-1": profileWith({
        draftTheme: { ...activeTheme, footerText: "draft-footer" },
      }),
    });
    await renderForm();
    typeFooter("never-saved");
    clickButton(branding.actions.discardDraft);
    await advance(AUTOSAVE_MS + 20);

    expect(writes()).toEqual([
      { call: "DELETE entity-1/draft?expectedRevision=4", body: null },
    ]);
    expect(toast.success).toHaveBeenCalledWith(branding.toast.draftDiscarded);
    expect(footerInput().value).toBe("active-footer");
  });

  it("resets to the defaults only after the user agreed", async () => {
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await renderForm();
    clickButton(branding.actions.confirmDefaults);
    await advance();
    expect(writes()).toEqual([]);

    clickButton(branding.actions.confirmDefaults);
    await advance();
    expect(writes()).toEqual([
      { call: "POST entity-1/reset", body: { expectedRevision: 4 } },
    ]);
    expect(toast.success).toHaveBeenCalledWith(branding.toast.defaultsConfirmed);
    expect(footerInput().value).toBe("");
  });

  it("stores an applied proposal as a draft of its extraction", async () => {
    await renderForm();
    clickButton("apply-proposal");
    await advance(AUTOSAVE_MS + 20);

    expect(writes()).toEqual([
      {
        call: "PUT entity-1/draft",
        body: {
          expectedRevision: 4,
          theme: { ...DEFAULT_DOCUMENT_BRAND_THEME, footerText: "proposed" },
          extractionId: "extraction-1",
        },
      },
    ]);
    expect(footerInput().value).toBe("proposed");
  });

  it("previews the edited theme with the sample of the country and drops the preview on the next edit", async () => {
    await renderForm();
    typeFooter("previewed");
    clickButton(branding.actions.previewSample);
    await advance();

    expect(writes()).toEqual([
      {
        call: "POST entity-1/preview",
        body: {
          theme: { ...activeTheme, footerText: "previewed" },
          sample: "AT_STANDARD",
        },
      },
    ]);
    expect(screen.getByTitle(branding.preview.iframeTitle)).toBeTruthy();

    typeFooter("changed");
    await advance();
    expect(screen.queryByTitle(branding.preview.iframeTitle)).toBeNull();
  });

  it("puts a validated logo into the draft and keeps the text field mounted", async () => {
    await renderForm();
    const input = footerInput();
    input.focus();
    fireEvent.change(screen.getByLabelText(branding.logo.label), {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });
    await advance();
    await advance(AUTOSAVE_MS + 20);

    expect(toast.message).toHaveBeenCalledWith(branding.toast.logoUploaded);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      branding.toast.logoValidated,
    );
    expect(writes().at(-1)).toEqual({
      call: "PUT entity-1/draft",
      body: { expectedRevision: 4, theme: { ...activeTheme, logoAssetId: "logo-1" } },
    });
    expect(document.activeElement).toBe(input);
  });

  it("drops an edit that is waiting for the autosave when another legal entity is shown", async () => {
    const { showEntity } = await renderForm();
    typeFooter("entity-1-edit");
    act(() => showEntity(otherEntity));
    await advance(AUTOSAVE_MS + 20);

    expect(writes()).toEqual([]);
    expect(footerInput().value).toBe("other-footer");
  });

  it("does not send edits left over from a re-apply to another legal entity shown at the same moment", async () => {
    const { showEntity } = await renderForm();
    const answer = server.respond;
    let releaseReapply = () => {};
    let draftWrites = 0;
    server.respond = async (call, body) => {
      if (!call.startsWith("PUT ")) return answer(call, body);
      draftWrites += 1;
      if (draftWrites === 1) return Response.json({}, { status: 409 });
      await new Promise<void>((resolve) => {
        releaseReapply = resolve;
      });
      return answer(call, body);
    };
    typeFooter("entity-1-edit");
    await advance(AUTOSAVE_MS + 20);
    clickButton(branding.conflict.keep);
    await advance();
    typeFooter("changed-while-storing");

    // The switch lands in the same commit as the end of the re-apply, which schedules a follow-up autosave.
    vi.mocked(toast.success).mockImplementationOnce(() => {
      showEntity(otherEntity);
      return "";
    });
    releaseReapply();
    await advance(AUTOSAVE_MS + 20);

    expect(toast.success).toHaveBeenCalledWith(branding.toast.reapplied);
    expect(writes().map(({ call }) => call)).toEqual([
      "PUT entity-1/draft",
      "PUT entity-1/draft",
    ]);
    expect(footerInput().value).toBe("other-footer");
  });
});
