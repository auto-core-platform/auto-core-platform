import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchWithAuth } from "./client";
import { throwHttpError } from "@/lib/error-utils";

export type DocumentBrandTheme = {
  schemaVersion: 1;
  presetId: "standard-v1";
  logoAssetId: string | null;
  primaryColor: string;
  secondaryColor: string;
  fontId: "acp-sans-v1";
  headerBand: "none" | "primary" | "secondary";
  footerBand: "none" | "primary" | "secondary";
  headerText: string;
  footerText: string;
};

export type DocumentBrandUploadConstraints = {
  maxBytes: number;
  mimeTypes: string[];
  accept: string;
  /** Still on the wire; the UI builds its hint from `mimeTypes` and `maxBytes`. */
  requirementLabel: string;
};

export type DocumentBrandProfile = {
  revision: number;
  activeRevision: number;
  activeTheme: DocumentBrandTheme;
  draftTheme: DocumentBrandTheme | null;
  confirmedAt: string | null;
  confirmedByUserId: string | null;
  capabilities: {
    extractionAvailable: boolean;
    theme: { decorativeTextMaxCodePoints: number };
    uploads: {
      logo: DocumentBrandUploadConstraints;
      source: DocumentBrandUploadConstraints;
    };
  };
  draftSourceAssetId: string | null;
  draftSourceAsset: DocumentBrandAsset | null;
};

export type DocumentBrandAsset = {
  id: string;
  purpose: "SOURCE" | "LOGO";
  state: "QUARANTINED" | "READY" | "REJECTED" | "DELETING" | "DELETED";
  detectedMimeType: string | null;
  byteLength: number;
  pixelWidth: number | null;
  pixelHeight: number | null;
  failureCode: string | null;
  originalFilename: string | null;
  pagePreviewAvailable: boolean;
  createdAt: string;
  expiresAt: string | null;
};

export type DocumentBrandExtraction = {
  id: string;
  state: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "DISCARDED";
  proposal: DocumentBrandTheme | null;
  warnings: string[];
  baseRevision: number;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  failureCode: string | null;
};

export const DEFAULT_DOCUMENT_BRAND_THEME: DocumentBrandTheme = {
  schemaVersion: 1,
  presetId: "standard-v1",
  logoAssetId: null,
  primaryColor: "#111827",
  secondaryColor: "#E5E7EB",
  fontId: "acp-sans-v1",
  headerBand: "none",
  footerBand: "none",
  headerText: "",
  footerText: "",
};

export const documentBrandingKeys = {
  all: ["document-branding"] as const,
  profile: (legalEntityId: string) =>
    [...documentBrandingKeys.all, "profile", legalEntityId] as const,
  footerStatuses: (legalEntityId: string) =>
    [...documentBrandingKeys.all, "footer-status", legalEntityId] as const,
  footerUpdate: (legalEntityId: string) =>
    [...documentBrandingKeys.all, "footer-update", legalEntityId] as const,
  asset: (legalEntityId: string, assetId: string) =>
    [...documentBrandingKeys.all, "asset", legalEntityId, assetId] as const,
  extraction: (legalEntityId: string, extractionId: string) =>
    [...documentBrandingKeys.all, "extraction", legalEntityId, extractionId] as const,
};

export function useDocumentBrandProfile(legalEntityId: string | null) {
  return useQuery<DocumentBrandProfile>({
    queryKey: documentBrandingKeys.profile(legalEntityId ?? ""),
    enabled: Boolean(legalEntityId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding`,
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to load document branding");
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    refetchOnWindowFocus: true,
  });
}

/**
 * Whether the printed or drafted footer still holds seller values the legal entity has replaced.
 * `sellerVersion` changes with the entity's footer values, so an address change asks again.
 */
export function useDocumentBrandFooterStatus(
  legalEntityId: string,
  sellerVersion: string,
) {
  return useQuery<{ outdated: boolean }>({
    queryKey: [...documentBrandingKeys.footerStatuses(legalEntityId), sellerVersion],
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding/footer-status`,
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to check the footer text");
      }
      return response.json() as Promise<{ outdated: boolean }>;
    },
  });
}

export function useUpdateDocumentBrandFooter(legalEntityId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: documentBrandingKeys.footerUpdate(legalEntityId),
    mutationFn: async () => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding/footer-update`,
        { method: "POST" },
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to update the footer text");
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    onSuccess: async (profile) => {
      queryClient.setQueryData(documentBrandingKeys.profile(legalEntityId), profile);
      await queryClient.invalidateQueries({
        queryKey: documentBrandingKeys.footerStatuses(legalEntityId),
      });
    },
  });
}

export function useSaveDocumentBrandDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      expectedRevision: number;
      theme: DocumentBrandTheme;
      extractionId?: string;
      signal?: AbortSignal;
    }) => {
      const { legalEntityId, signal, ...body } = payload;
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding/draft`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        },
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to save document branding");
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    onSuccess: (profile, payload) => {
      queryClient.setQueryData(
        documentBrandingKeys.profile(payload.legalEntityId),
        profile,
      );
      void queryClient.invalidateQueries({
        queryKey: documentBrandingKeys.footerStatuses(payload.legalEntityId),
      });
    },
  });
}

export function useConfirmDocumentBranding(action: "confirm" | "reset") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      expectedRevision: number;
      idempotencyKey: string;
    }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/${action}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": payload.idempotencyKey,
          },
          body: JSON.stringify({ expectedRevision: payload.expectedRevision }),
        },
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to confirm document branding");
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    onSuccess: (profile, payload) => {
      queryClient.setQueryData(
        documentBrandingKeys.profile(payload.legalEntityId),
        profile,
      );
      void queryClient.invalidateQueries({
        queryKey: documentBrandingKeys.footerStatuses(payload.legalEntityId),
      });
    },
  });
}

/**
 * Removes a draft sub-resource. Both endpoints delete with `expectedRevision` in the query and
 * answer with the refreshed profile.
 */
function useDeleteDocumentBrandDraftResource(
  resource: "draft" | "draft/source",
  fallbackMessage: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      expectedRevision: number;
    }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/${resource}?expectedRevision=${payload.expectedRevision}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        await throwHttpError(response, fallbackMessage);
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    onSuccess: (profile, payload) => {
      queryClient.setQueryData(
        documentBrandingKeys.profile(payload.legalEntityId),
        profile,
      );
      void queryClient.invalidateQueries({
        queryKey: documentBrandingKeys.footerStatuses(payload.legalEntityId),
      });
    },
  });
}

export function useDiscardDocumentBrandDraft() {
  return useDeleteDocumentBrandDraftResource(
    "draft",
    "Failed to discard document branding draft",
  );
}

function pdfFromBase64(base64: string): Blob {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: "application/pdf" });
}

export function usePreviewDocumentBranding() {
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      theme: DocumentBrandTheme;
      sample: "AT_STANDARD" | "DE_STANDARD";
    }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/preview`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            theme: payload.theme,
            sample: payload.sample,
          }),
        },
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to create preview");
      }
      const { pdfBase64, warnings, themeHash } = (await response.json()) as {
        pdfBase64: string;
        warnings: string[];
        themeHash: string;
      };
      return { pdf: pdfFromBase64(pdfBase64), warnings, themeHash };
    },
  });
}

export function useDocumentBrandAsset(
  legalEntityId: string,
  assetId: string | null,
) {
  const pollingStartedAt = useRef<number | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const query = useQuery<DocumentBrandAsset>({
    queryKey: documentBrandingKeys.asset(legalEntityId, assetId ?? ""),
    enabled: Boolean(legalEntityId && assetId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding/assets/${assetId}`,
      );
      if (!response.ok) {
        await throwHttpError(
          response,
          "Failed to read uploaded asset status",
        );
      }
      return response.json() as Promise<DocumentBrandAsset>;
    },
    refetchInterval: (currentQuery) => {
      const isQuarantined = currentQuery.state.data?.state === "QUARANTINED";
      const startedAt = pollingStartedAt.current;
      const withinPollingLimit =
        startedAt !== null && Date.now() - startedAt < 2 * 60 * 1000;
      return isQuarantined && withinPollingLimit ? 2000 : false;
    },
  });
  useEffect(() => {
    pollingStartedAt.current = assetId ? Date.now() : null;
    setPollTimedOut(false);
  }, [assetId]);
  useEffect(() => {
    if (query.data?.state !== "QUARANTINED" || !assetId) {
      setPollTimedOut(false);
      return;
    }
    const startedAt = pollingStartedAt.current;
    if (startedAt === null) return;
    const remaining = Math.max(
      0,
      2 * 60 * 1000 - (Date.now() - startedAt),
    );
    if (remaining === 0) {
      setPollTimedOut(true);
      return;
    }
    const timeout = setTimeout(() => setPollTimedOut(true), remaining);
    return () => clearTimeout(timeout);
  }, [assetId, query.data?.state]);
  return { ...query, pollTimedOut };
}

export function useAttachDocumentBrandDraftSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      expectedRevision: number;
      sourceAssetId: string;
    }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/draft/source`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedRevision: payload.expectedRevision,
            sourceAssetId: payload.sourceAssetId,
          }),
        },
      );
      if (!response.ok) {
        await throwHttpError(response, "Failed to attach letterhead source");
      }
      return response.json() as Promise<DocumentBrandProfile>;
    },
    onSuccess: (profile, payload) => {
      queryClient.setQueryData(
        documentBrandingKeys.profile(payload.legalEntityId),
        profile,
      );
      void queryClient.invalidateQueries({
        queryKey: documentBrandingKeys.footerStatuses(payload.legalEntityId),
      });
    },
  });
}

export function useRemoveDocumentBrandDraftSource() {
  return useDeleteDocumentBrandDraftResource(
    "draft/source",
    "Failed to remove letterhead source",
  );
}

export function useUploadDocumentBrandAsset() {
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      purpose: "SOURCE" | "LOGO";
      file: File;
    }) => {
      const body = new FormData();
      body.append("purpose", payload.purpose);
      body.append("file", payload.file);
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/assets`,
        { method: "POST", body },
      );
      if (!response.ok) {
        await throwHttpError(
          response,
          "Failed to upload document branding asset",
        );
      }
      return response.json() as Promise<DocumentBrandAsset>;
    },
  });
}

export function useCreateDocumentBrandExtraction() {
  return useMutation({
    mutationFn: async (payload: {
      legalEntityId: string;
      sourceAssetId: string;
      expectedRevision: number;
      idempotencyKey: string;
    }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/extractions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": payload.idempotencyKey,
          },
          body: JSON.stringify({
            sourceAssetId: payload.sourceAssetId,
            expectedRevision: payload.expectedRevision,
          }),
        },
      );
      if (!response.ok) {
        await throwHttpError(
          response,
          "Could not start letterhead extraction",
        );
      }
      return response.json() as Promise<DocumentBrandExtraction>;
    },
  });
}

export function useDocumentBrandExtraction(
  legalEntityId: string,
  extractionId: string | null,
  polling: boolean,
) {
  return useQuery<DocumentBrandExtraction>({
    queryKey: documentBrandingKeys.extraction(legalEntityId, extractionId ?? ""),
    enabled: Boolean(legalEntityId && extractionId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${legalEntityId}/document-branding/extractions/${extractionId}`,
      );
      if (!response.ok) {
        await throwHttpError(response, "Could not read extraction status");
      }
      return response.json() as Promise<DocumentBrandExtraction>;
    },
    refetchInterval: (query) =>
      polling && ["QUEUED", "RUNNING"].includes(query.state.data?.state ?? "")
        ? 2000
        : false,
    refetchOnWindowFocus: false,
  });
}

export function useDiscardDocumentBrandExtraction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { legalEntityId: string; extractionId: string }) => {
      const response = await fetchWithAuth(
        `/api/legal-entities/${payload.legalEntityId}/document-branding/extractions/${payload.extractionId}/discard`,
        { method: "POST" },
      );
      if (!response.ok) {
        await throwHttpError(response, "Could not discard extraction");
      }
      return response.json() as Promise<DocumentBrandExtraction>;
    },
    onSuccess: (extraction, payload) => {
      queryClient.setQueryData(
        documentBrandingKeys.extraction(payload.legalEntityId, payload.extractionId),
        extraction,
      );
    },
  });
}
