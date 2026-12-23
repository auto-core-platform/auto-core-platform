import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ImportJob } from "@/api/imports";

import { DataImportApplyDialog } from "./data-import-apply-dialog";

const job = {
  id: "job-1",
  totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
} as unknown as ImportJob;

function renderDialog(
  overrides: Partial<Parameters<typeof DataImportApplyDialog>[0]> = {},
) {
  const onConfirm = vi.fn();
  const onAcceptedChange = vi.fn();
  render(
    <DataImportApplyDialog
      open
      onOpenChange={vi.fn()}
      job={job}
      entityType="CUSTOMER"
      acceptAllPriceJumps={false}
      acceptedRowNumbers={[]}
      isApplying={false}
      onConfirm={onConfirm}
      onOlderSnapshotAcceptedChange={onAcceptedChange}
      {...overrides}
    />,
  );
  return { onConfirm, onAcceptedChange };
}

describe("DataImportApplyDialog older snapshot", () => {
  it("shows no confirmation while the server did not ask for one", () => {
    renderDialog();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByTestId("disabled-reason")).toBeNull();
  });

  it("blocks apply with a visible reason until the replacement is confirmed", () => {
    const { onConfirm, onAcceptedChange } = renderDialog({
      olderSnapshotRequired: true,
      olderSnapshotAccepted: false,
    });
    expect(screen.getByTestId("disabled-reason")).toBeInTheDocument();
    const apply = screen
      .getAllByRole("button")
      .find((button) => button.hasAttribute("aria-describedby"));
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onAcceptedChange).toHaveBeenCalledWith(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("enables apply once the replacement is confirmed", () => {
    renderDialog({ olderSnapshotRequired: true, olderSnapshotAccepted: true });
    expect(screen.queryByTestId("disabled-reason")).toBeNull();
    expect(screen.getByRole("checkbox")).toBeChecked();
  });
});

describe("DataImportApplyDialog snapshot replacement", () => {
  it("blocks apply with a visible reason until the replacement is confirmed", () => {
    const onChange = vi.fn();
    renderDialog({
      snapshotReplacementRequired: true,
      onSnapshotReplacementAcceptedChange: onChange,
    });
    expect(screen.getByTestId("disabled-reason")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("asks for both confirmations when the file is also older", () => {
    renderDialog({
      olderSnapshotRequired: true,
      olderSnapshotAccepted: true,
      snapshotReplacementRequired: true,
    });
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByTestId("disabled-reason")).toBeInTheDocument();
  });
});
