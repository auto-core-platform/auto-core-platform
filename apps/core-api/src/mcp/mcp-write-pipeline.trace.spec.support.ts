import { vi } from 'vitest';

/** Typed stubs for the three host deps added after invoiceWorkshopDraftPropose. */
export function mcpWriteTracePipelineHostDeps() {
  return {
    workshopEstimateSendPropose: {
      enrichInput: async (input: unknown) => input,
    },
    workshopMediaUploadMcp: {
      previewUploadSlot: vi.fn(),
      createUploadSlot: vi.fn(),
    },
    weeklyReportMcp: {
      preview: vi.fn(),
      execute: vi.fn(),
      refreshReplayResult: vi.fn(),
    },
  };
}
