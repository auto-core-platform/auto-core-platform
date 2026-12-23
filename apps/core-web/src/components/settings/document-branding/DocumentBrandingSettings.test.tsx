import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentBrandAsset } from "@/api/document-branding";
import type { LegalEntityRecord } from "@/api/site-admin";
import { createHttpError } from "@/lib/error-utils";
import { toast } from "sonner";
import type { UseDebouncedAutoSaveOptions } from "@/hooks/useDebouncedAutoSave";
import type { DocumentBrandTheme } from "@/api/document-branding";
import deCommon from "../../../../../../locales/de/common.json";
import deEnums from "../../../../../../locales/de/enums.json";
import deErrors from "../../../../../../locales/de/errors.json";
import deSettings from "../../../../../../locales/de/settings.json";
import enErrors from "../../../../../../locales/en/errors.json";
import enSettings from "../../../../../../locales/en/settings.json";
import { changeUiLanguage } from "@/lib/i18n";
import { DocumentBrandingSettings } from "./DocumentBrandingSettings";

function maxMiBLabel(maxBytes: number): string {
  const mib = maxBytes / (1024 * 1024);
  return Number.isInteger(mib) ? String(mib) : mib.toFixed(1);
}

function logoTooLargeCopy(codes: Record<string, string>): string {
  return codes.BRAND_LOGO_TOO_LARGE.replaceAll(
    "{{maxMiB}}",
    maxMiBLabel(fixtures.profile.capabilities.uploads.logo.maxBytes),
  );
}

function uploadTooLargeError(code: string) {
  return createHttpError("Upload rejected", 413, { code, maxMiB: "2" });
}

const branding = deSettings.documentBranding;
const logoHint = branding.logo.hint
  .replaceAll("{{types}}", "PNG")
  .replaceAll("{{maxMiB}}", "2");
const logoHintEn = enSettings.documentBranding.logo.hint
  .replaceAll("{{types}}", "PNG")
  .replaceAll("{{maxMiB}}", "2");
const footerTextLabel = new RegExp(branding.fields.footerText.split(" (")[0]);

const fixtures = vi.hoisted(() => ({
  clearPendingSave: vi.fn(),
  abortInFlightSave: vi.fn(),
  profile: {
    revision: 4,
    activeRevision: 3,
    activeTheme: {
      schemaVersion: 1 as const,
      presetId: "standard-v1" as const,
      logoAssetId: null as string | null,
      primaryColor: "#111827",
      secondaryColor: "#E5E7EB",
      fontId: "acp-sans-v1" as const,
      headerBand: "none" as const,
      footerBand: "none" as const,
      headerText: "",
      footerText: "",
    },
    draftTheme: null as null | Record<string, unknown>,
    confirmedAt: "2026-09-27T12:00:00.000Z",
    confirmedByUserId: "user-1",
    capabilities: {
      extractionAvailable: false,
      theme: { decorativeTextMaxCodePoints: 120 },
      uploads: {
        logo: {
          maxBytes: 2 * 1024 * 1024,
          mimeTypes: ["image/png"],
          accept: "image/png,.png",
        },
        source: {
          maxBytes: 10 * 1024 * 1024,
          mimeTypes: ["image/png", "application/pdf"],
          accept: "application/pdf,image/png,.pdf,.png",
        },
      },
    },
    draftSourceAssetId: null as string | null,
    draftSourceAsset: null as DocumentBrandAsset | null,
  },
  previewPdf: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
  previewWarnings: [] as string[],
  profileError: null as unknown,
  assetStatus: {
    data: null as null | {
      id: string;
      state: string;
      failureCode?: string;
      originalFilename?: string;
      pixelWidth?: number;
      pixelHeight?: number;
    },
    pollTimedOut: false,
    refetch: vi.fn(),
  },
  storedLogoStatus: {
    data: null as null | {
      id: string;
      state: string;
      originalFilename?: string;
      pixelWidth?: number;
      pixelHeight?: number;
    },
    pollTimedOut: false,
    refetch: vi.fn(),
  },
  sourceAssetStatus: {
    data: null as null | { id: string; state: string; failureCode?: string },
    pollTimedOut: false,
    refetch: vi.fn(),
  },
  upload: vi.fn(),
  refetchProfile: vi.fn(),
  saveDraft: vi.fn(),
  saveStatus: "saved" as "idle" | "saving" | "saved" | "error",
  markIdle: vi.fn(),
  markSaved: vi.fn(),
  triggerAutoSave: vi.fn(),
  autoSaveOptions: null as UseDebouncedAutoSaveOptions<DocumentBrandTheme> | null,
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("@/api/document-branding", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/document-branding")>();
  return {
    ...actual,
    useDocumentBrandProfile: () => ({
      data: fixtures.profile,
      isLoading: false,
      error: fixtures.profileError,
      refetch: fixtures.refetchProfile,
    }),
    useDocumentBrandAsset: (_legalEntityId: string, assetId: string | null) =>
      assetId === "source-1"
        ? fixtures.sourceAssetStatus
        : assetId !== null &&
            assetId === fixtures.profile.activeTheme.logoAssetId
          ? fixtures.storedLogoStatus
          : fixtures.assetStatus,
    useSaveDocumentBrandDraft: () => ({
      mutateAsync: fixtures.saveDraft,
      isPending: false,
    }),
    useConfirmDocumentBranding: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDiscardDocumentBrandDraft: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    usePreviewDocumentBranding: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
      data: {
        pdf: fixtures.previewPdf,
        warnings: fixtures.previewWarnings,
        themeHash: "a".repeat(64),
      },
      reset: vi.fn(),
    }),
    useUploadDocumentBrandAsset: () => ({
      mutateAsync: fixtures.upload,
      isPending: false,
    }),
    useCreateDocumentBrandExtraction: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDiscardDocumentBrandExtraction: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDocumentBrandExtraction: () => ({
      data: null,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    }),
  };
});

vi.mock("./LetterheadSourceAsset", () => ({
  LetterheadSourceAsset: () => null,
}));

vi.mock("@/hooks/useDebouncedAutoSave", () => ({
  useDebouncedAutoSave: (options: UseDebouncedAutoSaveOptions<DocumentBrandTheme>) => {
    fixtures.autoSaveOptions = options;
    return {
      saveStatus: fixtures.saveStatus,
      triggerAutoSave: fixtures.triggerAutoSave,
      clearPendingSave: fixtures.clearPendingSave,
      abortInFlightSave: fixtures.abortInFlightSave,
      markIdle: fixtures.markIdle,
      markSaved: fixtures.markSaved,
    };
  },
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  fixtures.profile.draftTheme = null;
  fixtures.profile.activeTheme = {
    schemaVersion: 1 as const,
    presetId: "standard-v1" as const,
    logoAssetId: null as string | null,
    primaryColor: "#111827",
    secondaryColor: "#E5E7EB",
    fontId: "acp-sans-v1" as const,
    headerBand: "none" as const,
    footerBand: "none" as const,
    headerText: "",
    footerText: "",
  };
  fixtures.profile.capabilities.extractionAvailable = false;
  fixtures.assetStatus.data = null;
  fixtures.storedLogoStatus.data = null;
  fixtures.sourceAssetStatus.data = null;
  fixtures.previewWarnings = [];
  fixtures.profileError = null;
  fixtures.upload.mockReset();
  fixtures.refetchProfile.mockReset();
  fixtures.saveDraft.mockReset();
  fixtures.saveStatus = "saved";
  fixtures.markIdle.mockReset();
  fixtures.markSaved.mockReset();
  fixtures.triggerAutoSave.mockReset();
  fixtures.autoSaveOptions = null;
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.message).mockReset();
  vi.mocked(toast.success).mockReset();
});

const entity = {
  id: "entity-1",
  name: "Example GmbH",
  country_iso: "AT",
  is_active: true,
} as LegalEntityRecord;

describe("DocumentBrandingSettings", () => {
  it("shows the confirmed appearance separately from the editable draft", () => {
    render(<DocumentBrandingSettings entity={entity} />);

    expect(
      screen.getByRole("heading", { name: branding.title }),
    ).toBeTruthy();
    expect(screen.getByLabelText(branding.fields.primaryColor)).toHaveProperty(
      "value",
      "#111827",
    );
    expect(
      screen
        .getByRole("button", { name: branding.actions.confirm })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("allows explicit confirmation and discard when a saved draft exists", () => {
    fixtures.profile.draftTheme = {
      ...fixtures.profile.activeTheme,
      headerText: "Draft",
    };
    render(<DocumentBrandingSettings entity={entity} />);

    expect(
      screen
        .getByRole("button", { name: branding.actions.confirm })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.getByRole("button", { name: branding.actions.discardDraft })).toBeTruthy();
  });

  it("shows the sample PDF in a frame through an object URL", () => {
    const createObjectURL = vi.fn(() => "blob:sample");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });

    render(<DocumentBrandingSettings entity={entity} />);

    const preview = screen.getByTitle(branding.preview.iframeTitle);
    expect(preview.getAttribute("src")).toBe("blob:sample");
    expect(createObjectURL).toHaveBeenCalledWith(fixtures.previewPdf);
  });

  it("shows the bounded PNG logo upload control with a German hint", () => {
    render(<DocumentBrandingSettings entity={entity} />);
    expect(screen.getByLabelText(branding.logo.label)).toHaveProperty(
      "accept",
      "image/png,.png",
    );
    expect(screen.getByText(logoHint)).toBeTruthy();
  });

  it("shows the logo upload hint in English when the UI language is English", async () => {
    await changeUiLanguage("en");
    render(<DocumentBrandingSettings entity={entity} />);
    expect(screen.getByText(logoHintEn).textContent).toBe(logoHintEn);
    expect(screen.queryByText(logoHint)).toBeNull();
  });

  it.each([
    "BRAND_LOGO_TOO_LARGE",
    "BRAND_PNG_INVALID",
    "BRAND_PNG_DIMENSIONS_INVALID",
    "BRAND_ASSET_QUARANTINE_MISSING",
  ] as const)(
    "reports an asynchronously rejected logo in German for %s",
    async (failureCode) => {
      fixtures.upload.mockImplementation(async () => {
        fixtures.assetStatus.data = {
          id: "asset-1",
          state: "REJECTED",
          failureCode,
        };
        return { id: "asset-1" };
      });
      render(<DocumentBrandingSettings entity={entity} />);

      fireEvent.change(screen.getByLabelText(branding.logo.label), {
        target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
      });

      const expectedDescription =
        failureCode === "BRAND_LOGO_TOO_LARGE"
          ? logoTooLargeCopy(deErrors.codes)
          : deErrors.codes[failureCode];
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(branding.toast.logoRejected, {
          description: expectedDescription,
        }),
      );
    },
  );

  it("shows the logo limit in German when an oversized logo upload is refused", async () => {
    fixtures.upload.mockRejectedValue(
      uploadTooLargeError("BRAND_LOGO_TOO_LARGE"),
    );
    render(<DocumentBrandingSettings entity={entity} />);

    fireEvent.change(screen.getByLabelText(branding.logo.label), {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        branding.toast.logoUploadFailed,
        { description: logoTooLargeCopy(deErrors.codes) },
      ),
    );
    const [, options] = vi.mocked(toast.error).mock.lastCall ?? [];
    expect(options?.description).toContain("2 MiB");
    expect(options?.description).not.toContain("Briefpapier");
  });

  it("shows the logo limit in English when an oversized logo upload is refused", async () => {
    await changeUiLanguage("en");
    fixtures.upload.mockRejectedValue(
      uploadTooLargeError("BRAND_LOGO_TOO_LARGE"),
    );
    render(<DocumentBrandingSettings entity={entity} />);

    fireEvent.change(screen.getByLabelText(branding.logo.label), {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        enSettings.documentBranding.toast.logoUploadFailed,
        { description: logoTooLargeCopy(enErrors.codes) },
      ),
    );
  });

  it("reports an unknown logo rejection with generic German copy", async () => {
    fixtures.upload.mockImplementation(async () => {
      fixtures.assetStatus.data = {
        id: "asset-1",
        state: "REJECTED",
        failureCode: "BRAND_FUTURE_FAILURE",
      };
      return { id: "asset-1" };
    });
    render(<DocumentBrandingSettings entity={entity} />);

    fireEvent.change(screen.getByLabelText(branding.logo.label), {
      target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
    });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(branding.toast.logoRejected, {
        description: branding.errors.logoRejected,
      }),
    );
  });

  it("translates preview warnings instead of showing the code", () => {
    fixtures.previewWarnings = [
      "HEADER_TEXT_MAY_BE_CLIPPED",
      "FOOTER_TEXT_MAY_BE_CLIPPED",
      "SOME_FUTURE_WARNING",
    ];
    render(<DocumentBrandingSettings entity={entity} />);

    const warnings = screen.getByRole("list", {
      name: branding.preview.warningsAria,
    });
    expect(warnings.textContent).toContain(
      deEnums.documentBrandPreviewWarning.HEADER_TEXT_MAY_BE_CLIPPED,
    );
    expect(warnings.textContent).toContain(
      deEnums.documentBrandPreviewWarning.FOOTER_TEXT_MAY_BE_CLIPPED,
    );
    expect(warnings.textContent).toContain(
      deEnums.documentBrandPreviewWarning.generic,
    );
    expect(warnings.textContent).not.toMatch(/may be clipped/i);
  });

  it("shows translated copy when the branding profile cannot be loaded", () => {
    fixtures.profileError = createHttpError("Legal entity not found", 404);
    render(<DocumentBrandingSettings entity={entity} />);

    expect(screen.getByRole("alert").textContent).toBe(
      deErrors.codes.HTTP_404,
    );
  });

  it("enables extraction when the draft letterhead source is validated", async () => {
    fixtures.profile.capabilities.extractionAvailable = true;
    fixtures.profile.draftSourceAssetId = "source-1";
    fixtures.profile.draftSourceAsset = {
      id: "source-1",
      purpose: "SOURCE",
      state: "READY",
      detectedMimeType: "image/png",
      byteLength: 0,
      pixelWidth: null,
      pixelHeight: null,
      failureCode: null,
      originalFilename: null,
      pagePreviewAvailable: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: null,
    };
    fixtures.sourceAssetStatus.data = { id: "source-1", state: "READY" };
    const { rerender } = render(<DocumentBrandingSettings entity={entity} />);

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: branding.letterheadImport.extract })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(
      screen.queryByText(branding.letterheadImport.uploadFirst),
    ).toBeNull();

    fixtures.profile.draftSourceAssetId = null;
    fixtures.profile.draftSourceAsset = null;
    fixtures.sourceAssetStatus.data = null;
    rerender(
      <DocumentBrandingSettings entity={{ ...entity, id: "entity-2" }} />,
    );

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: branding.letterheadImport.extract })
          .hasAttribute("disabled"),
      ).toBe(true),
    );
  });

  it("does not show the saved indicator while decorative text fails validation", () => {
    render(<DocumentBrandingSettings entity={entity} />);

    expect(screen.getByText(deCommon.documentSave.saved)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "x".repeat(121) },
    });

    expect(screen.queryByText(deCommon.documentSave.saved)).toBeNull();
  });

  function triggerRevisionConflict() {
    act(() => {
      fixtures.autoSaveOptions?.onError?.(
        createHttpError("Branding revision conflict", 409),
      );
    });
  }

  it("shows conflict recovery actions after a revision conflict", () => {
    render(<DocumentBrandingSettings entity={entity} />);
    triggerRevisionConflict();

    expect(screen.getByRole("button", { name: branding.conflict.reload })).toBeTruthy();
    expect(screen.getByRole("button", { name: branding.conflict.keep })).toBeTruthy();
  });

  it("keeps local edits when reload latest refetch fails", async () => {
    render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "local-edit" },
    });
    triggerRevisionConflict();
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: false,
      data: {
        ...fixtures.profile,
        activeTheme: {
          ...fixtures.profile.activeTheme,
          footerText: "stale-server-copy",
        },
      },
      error: new Error("network down"),
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.reload }));

    await waitFor(() =>
      expect(screen.getByLabelText(footerTextLabel)).toHaveProperty(
        "value",
        "local-edit",
      ),
    );
    expect(toast.message).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it("applies the server draft when reload latest refetch succeeds", async () => {
    render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "local-edit" },
    });
    triggerRevisionConflict();
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: true,
      data: {
        ...fixtures.profile,
        revision: 9,
        activeTheme: {
          ...fixtures.profile.activeTheme,
          footerText: "server-copy",
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.reload }));

    await waitFor(() =>
      expect(screen.getByLabelText(footerTextLabel)).toHaveProperty(
        "value",
        "server-copy",
      ),
    );
    expect(toast.message).toHaveBeenCalledWith(
      branding.toast.reloaded,
    );
    expect(fixtures.markIdle).toHaveBeenCalled();
  });

  it("re-applies local edits on the latest revision after a successful refetch", async () => {
    render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "local-edit" },
    });
    triggerRevisionConflict();
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: true,
      data: { ...fixtures.profile, revision: 9 },
    });
    fixtures.saveDraft.mockResolvedValue({
      ...fixtures.profile,
      revision: 10,
      draftTheme: {
        ...fixtures.profile.activeTheme,
        footerText: "local-edit",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.keep }));

    await waitFor(() =>
      expect(fixtures.saveDraft).toHaveBeenCalledWith({
        legalEntityId: entity.id,
        expectedRevision: 9,
        theme: expect.objectContaining({ footerText: "local-edit" }),
      }),
    );
    await waitFor(() => expect(fixtures.markSaved).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: branding.conflict.reload })).toBeNull(),
    );
  });

  it("clears save failed indicator after keep my edits succeeds", async () => {
    fixtures.saveStatus = "error";
    const { rerender } = render(<DocumentBrandingSettings entity={entity} />);
    expect(screen.getByText(deCommon.documentSave.error)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "local-edit" },
    });
    triggerRevisionConflict();
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: true,
      data: { ...fixtures.profile, revision: 9 },
    });
    fixtures.saveDraft.mockResolvedValue({
      ...fixtures.profile,
      revision: 10,
      draftTheme: {
        ...fixtures.profile.activeTheme,
        footerText: "local-edit",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.keep }));

    await waitFor(() => expect(fixtures.markSaved).toHaveBeenCalled());
    fixtures.saveStatus = "saved";
    rerender(<DocumentBrandingSettings entity={entity} />);
    expect(screen.queryByText(deCommon.documentSave.error)).toBeNull();
    expect(screen.getByText(deCommon.documentSave.saved)).toBeTruthy();
  });

  it("saves the latest theme when footer changes during keep my edits refetch", async () => {
    let resolveRefetch:
      | ((value: {
          isSuccess: boolean;
          data: typeof fixtures.profile;
        }) => void)
      | undefined;
    fixtures.refetchProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefetch = resolve;
        }),
    );

    render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "before-refetch" },
    });
    triggerRevisionConflict();
    fixtures.saveDraft.mockResolvedValue({
      ...fixtures.profile,
      revision: 10,
      draftTheme: {
        ...fixtures.profile.activeTheme,
        footerText: "after-refetch",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.keep }));

    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "after-refetch" },
    });

    await act(async () => {
      resolveRefetch?.({
        isSuccess: true,
        data: { ...fixtures.profile, revision: 9 },
      });
    });

    await waitFor(() =>
      expect(fixtures.saveDraft).toHaveBeenCalledWith({
        legalEntityId: entity.id,
        expectedRevision: 9,
        theme: expect.objectContaining({ footerText: "after-refetch" }),
      }),
    );
  });

  it("autosaves theme edits that land while keep my edits is saving", async () => {
    let resolveSave:
      | ((value: {
          revision: number;
          draftTheme: Record<string, unknown>;
        }) => void)
      | undefined;
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: true,
      data: { ...fixtures.profile, revision: 9 },
    });
    fixtures.saveDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );

    render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "local-edit" },
    });
    triggerRevisionConflict();

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.keep }));

    await waitFor(() => expect(fixtures.refetchProfile).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "typed-during-put" },
    });

    await act(async () => {
      resolveSave?.({
        revision: 10,
        draftTheme: {
          ...fixtures.profile.activeTheme,
          footerText: "local-edit",
        },
      });
    });

    await waitFor(() => expect(fixtures.markSaved).toHaveBeenCalled());
    await waitFor(() =>
      expect(fixtures.triggerAutoSave).toHaveBeenCalledWith(
        expect.objectContaining({ footerText: "typed-during-put" }),
      ),
    );
  });

  it("ignores a stale reload when the legal entity changes before refetch completes", async () => {
    let resolveRefetch:
      | ((value: {
          isSuccess: boolean;
          data: typeof fixtures.profile;
        }) => void)
      | undefined;
    fixtures.refetchProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefetch = resolve;
        }),
    );

    const { rerender } = render(<DocumentBrandingSettings entity={entity} />);
    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "entity-a-local" },
    });
    triggerRevisionConflict();
    fireEvent.click(screen.getByRole("button", { name: branding.conflict.reload }));

    fixtures.profile.activeTheme = {
      ...fixtures.profile.activeTheme,
      footerText: "entity-b-profile",
    };
    rerender(
      <DocumentBrandingSettings entity={{ ...entity, id: "entity-2" }} />,
    );

    await waitFor(() =>
      expect(screen.getByLabelText(footerTextLabel)).toHaveProperty(
        "value",
        "entity-b-profile",
      ),
    );

    await act(async () => {
      resolveRefetch?.({
        isSuccess: true,
        data: {
          ...fixtures.profile,
          revision: 99,
          activeTheme: {
            ...fixtures.profile.activeTheme,
            footerText: "entity-a-stale-server",
          },
        },
      });
    });

    await waitFor(() =>
      expect(screen.getByLabelText(footerTextLabel)).toHaveProperty(
        "value",
        "entity-b-profile",
      ),
    );
    expect(fixtures.saveDraft).not.toHaveBeenCalled();
    expect(toast.message).not.toHaveBeenCalled();
  });

  it("does not save when keep my edits cannot refetch the latest profile", async () => {
    render(<DocumentBrandingSettings entity={entity} />);
    triggerRevisionConflict();
    fixtures.refetchProfile.mockResolvedValue({
      isSuccess: false,
      data: fixtures.profile,
      error: new Error("network down"),
    });

    fireEvent.click(screen.getByRole("button", { name: branding.conflict.keep }));

    await waitFor(() => expect(fixtures.saveDraft).not.toHaveBeenCalled());
    expect(screen.getByRole("button", { name: branding.conflict.keep })).toBeTruthy();
  });

  it("shows a character counter and inline validation for over-limit footer text", () => {
    render(<DocumentBrandingSettings entity={entity} />);

    fireEvent.change(screen.getByLabelText(footerTextLabel), {
      target: { value: "x".repeat(121) },
    });

    expect(screen.getByText("121/120")).toBeTruthy();
    expect(
      document.getElementById("brand-footer-text-error")?.textContent,
    ).toContain("120 characters");
  });

  it("shows the stored logo as an image with filename and no asset id", async () => {
    const logoId = "86e42481-870e-4e47-b321-5ac6d9537fc2";
    fixtures.profile.activeTheme = {
      ...fixtures.profile.activeTheme,
      logoAssetId: logoId,
    };
    fixtures.storedLogoStatus.data = {
      id: logoId,
      state: "READY",
      originalFilename: "autohaus-logo.png",
      pixelWidth: 640,
      pixelHeight: 240,
    };
    URL.createObjectURL = vi.fn(() => "blob:logo");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      blob: async () => new Blob(["x"], { type: "image/png" }),
    } as Response);
    render(<DocumentBrandingSettings entity={entity} />);

    expect(screen.getByText("autohaus-logo.png")).toBeTruthy();
    expect(screen.getByText("640 × 240 px")).toBeTruthy();
    expect(screen.getByRole("button", { name: branding.logo.replace })).toBeTruthy();
    expect(screen.getByRole("button", { name: branding.logo.remove })).toBeTruthy();
    expect(document.body.textContent).not.toContain(logoId);
    await waitFor(() =>
      expect(
        screen.getByRole("img", { name: /autohaus-logo\.png/ }).getAttribute("src"),
      ).toBe("blob:logo"),
    );
    vi.restoreAllMocks();
  });

  it("offers a manual status refresh when logo validation polling times out", async () => {
    fixtures.assetStatus.data = { id: "asset-1", state: "QUARANTINED" };
    fixtures.assetStatus.pollTimedOut = true;
    const { getByRole } = render(<DocumentBrandingSettings entity={entity} />);

    getByRole("button", { name: branding.logo.refreshStatus }).click();

    expect(fixtures.assetStatus.refetch).toHaveBeenCalledOnce();
  });
});

describe("DocumentBrandingSettings stale footer hint", () => {
  const sellerEntity = {
    ...entity,
    address_street: "Hauptstraße 1",
    address_zip: "1010",
    address_city: "Wien",
    vat_id: "ATU12345678",
  } as LegalEntityRecord;
  const staleFooter =
    "Example GmbH · Hauptstraße 1 · 1010 Wien · UID ATU12345678";

  function renderWithFooter(footerText: string) {
    fixtures.profile.draftTheme = {
      ...fixtures.profile.activeTheme,
      footerText,
    };
    return render(<DocumentBrandingSettings entity={sellerEntity} />);
  }

  it("shows the hint with a jump to the footer field after an address change", () => {
    const { rerender } = renderWithFooter(staleFooter);
    expect(screen.queryByTestId("brand-footer-stale-hint")).toBeNull();
    rerender(
      <DocumentBrandingSettings
        entity={{ ...sellerEntity, address_street: "Mariahilfer Straße 99" }}
      />,
    );
    expect(screen.getByText(branding.footerStale.message)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: branding.footerStale.action }),
    );
    expect(document.activeElement?.id).toBe("brand-footer-text");
  });

  it.each([
    ["empty footer", ""],
    ["name-only free text", "Example GmbH – Ihr Meisterbetrieb seit 1990"],
    ["name and UID without address", "Example GmbH · UID ATU12345678"],
  ])("shows no hint after an address change for %s", (_label, footerText) => {
    const { rerender } = renderWithFooter(footerText);
    rerender(
      <DocumentBrandingSettings
        entity={{ ...sellerEntity, address_street: "Mariahilfer Straße 99" }}
      />,
    );
    expect(screen.queryByTestId("brand-footer-stale-hint")).toBeNull();
  });
});
