import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerGermanUiForTests } from "@/test/german-ui";
import deCommon from "../../../../locales/de/common.json";
import deSettings from "../../../../locales/de/settings.json";
import {
  LockDateAlertDialog,
  FinanceSettingsTab,
  useFinanceSettingsForm,
} from "./settings-finance-tab";

const mockMutateAsync = vi.fn();
const mockSettings: {
  id: string;
  tenant_id: string;
  fiscal_year_start_month: number;
  legal_entity_id: string | null;
  lock_date: string | null;
  closing_date?: string | null;
  invoice_prefix: string;
  next_invoice_number: number;
  sales_order_prefix: string;
  next_sales_order_number: number;
  workshop_order_prefix: string;
  next_workshop_order_number: number;
} = {
  id: "fs-1",
  tenant_id: "tenant-1",
  fiscal_year_start_month: 1,
  legal_entity_id: "le-1",
  lock_date: "2025-12-31T00:00:00.000Z",
  invoice_prefix: "RE-2026-",
  next_invoice_number: 1001,
  sales_order_prefix: "SO-2026-",
  next_sales_order_number: 1001,
  workshop_order_prefix: "WO-2026-",
  next_workshop_order_number: 1,
};

// react-query hands out a stable `data` object until the cache changes; the form effect depends on it.
let mockSettingsCache: { key: string; data: object } | null = null;
const mockUseFinanceSettings = vi.fn((legalEntityId?: string) => {
  void legalEntityId;
  const key = JSON.stringify([mockSettings, mockLegalEntities]);
  if (mockSettingsCache?.key !== key) {
    mockSettingsCache = {
      key,
      data: { ...mockSettings, legal_entities: mockLegalEntities },
    };
  }
  return { data: mockSettingsCache.data, isLoading: false };
});
const mockUseUpdateFinanceSettings = vi.fn((legalEntityId?: string) => {
  void legalEntityId;
  return { mutateAsync: mockMutateAsync, isPending: false };
});
let mockLegalEntities: Array<{ id: string; name: string }> = [];

vi.mock("@/api/useFinance", () => ({
  useFinanceSettings: (legalEntityId?: string) =>
    mockUseFinanceSettings(legalEntityId),
  useUpdateFinanceSettings: (legalEntityId?: string) =>
    mockUseUpdateFinanceSettings(legalEntityId),
}));

// Needs a session and a query client; covered by e2e/settings-finance-period-unlock.spec.ts.
vi.mock("@/components/e-invoice/EInvoiceSellerCard", () => ({
  EInvoiceSellerCard: () => null,
}))
vi.mock("./settings-finance-period-unlock", () => ({
  FinancePeriodUnlock: () => null,
}));

vi.mock("@/components/settings/default-revenue-groups-settings", () => ({
  DefaultRevenueGroupsSettings: () => (
    <div data-testid="default-revenue-groups-settings" />
  ),
}));
vi.mock("@/components/settings/loaner-charge-settings-card", () => ({
  LoanerChargeSettingsCard: () => <div data-testid="loaner-charge-settings" />,
}));
vi.mock("@/components/settings/dunning-settings", () => ({
  DunningSettingsCard: () => null,
}));
vi.mock("@/components/settings/inventory-count-four-eyes-settings", () => ({
  InventoryCountFourEyesSettings: () => (
    <div data-testid="inventory-count-four-eyes-settings" />
  ),
}));
vi.mock("@/components/settings/accounting-export-settings-panel", () => ({
  AccountingExportSettingsPanel: ({
    hideProfile,
  }: {
    hideProfile?: boolean;
  }) => (
    <div
      data-testid="accounting-export-panel"
      data-hide-profile={String(hideProfile)}
    />
  ),
}));
vi.mock("@/components/settings/warranty-brand-settings", () => ({
  WarrantyBrandSettings: () => null,
}));

vi.mock("@/components/settings/split-invoicing-settings", () => ({
  SplitInvoicingSettings: () => <div data-testid="split-invoicing-settings" />,
}));

// The notice queries on its own; here only the range handed to it matters.
const draftNoticeProps = vi.fn();
vi.mock("@/components/finance/accounting-export-draft-notice", () => ({
  AccountingExportDraftNotice: (props: object) => {
    draftNoticeProps(props);
    return null;
  },
}));

registerGermanUiForTests();

function FinanceTabHarness({
  canEdit,
  initialLegalEntityId,
}: {
  canEdit: boolean;
  initialLegalEntityId?: string;
}) {
  const form = useFinanceSettingsForm(initialLegalEntityId);
  return (
    <>
      <FinanceSettingsTab
        form={form}
        canManageExports={canEdit}
        canEdit={canEdit}
      />
      <LockDateAlertDialog form={form} />
    </>
  );
}

function ExportTabHarness({
  canManageExports,
  canSeeExportProfile,
}: {
  canManageExports: boolean;
  canSeeExportProfile?: boolean;
}) {
  const form = useFinanceSettingsForm();
  return (
    <FinanceSettingsTab
      form={form}
      canManageExports={canManageExports}
      canSeeExportProfile={canSeeExportProfile}
      canEdit={false}
      openExportProfile={canManageExports}
    />
  );
}

function ActionHarness({ requestedAction }: { requestedAction: string }) {
  const form = useFinanceSettingsForm();
  return (
    <FinanceSettingsTab
      form={form}
      canManageExports={true}
      openExportProfile={true}
      requestedAction={requestedAction}
    />
  );
}

describe("FinanceSettingsTab Strg+K dialogs on the fiscal sub tab (AUT-4292)", () => {
  afterEach(() => cleanup());

  it.each(["finance.periodUnlock", "finance.eInvoiceActivation"])(
    "leaves the export sub tab for %s",
    (requestedAction) => {
      render(<ActionHarness requestedAction={requestedAction} />);

      expect(
        screen.getByRole("tab", { name: deSettings.finance.subTabs.fiscal }),
      ).toHaveAttribute("aria-selected", "true");
    },
  );
});

describe("FinanceSettingsTab month in closing (AUT-4901)", () => {
  afterEach(() => {
    cleanup();
    delete mockSettings.closing_date;
  });

  it.each([
    ["after the lock date", "2026-01-31", "Im Abschluss bis 31.01.2026: bis dahin bucht nur die Buchhaltung."],
    ["already locked", "2025-12-31", "Kein Monat im Abschluss"],
    ["missing", null, "Kein Monat im Abschluss"],
  ])("WHEN the closing date is %s THEN the line below the lock date says so", (_case, closingDate, text) => {
    mockSettings.closing_date = closingDate;
    render(<FinanceTabHarness canEdit={false} />);

    expect(screen.getByTestId("finance-closing-date")).toHaveTextContent(text);
  });
});

describe("FinanceSettingsTab export tab visibility (AUT-2297)", () => {
  afterEach(() => cleanup());

  // ACCOUNTING: export rights without member.update and without profile rights
  it("shows the export tab and panel read-only for a role with export rights but no edit rights", () => {
    render(
      <ExportTabHarness canManageExports={true} canSeeExportProfile={false} />,
    );

    expect(
      screen.getByRole("tab", {
        name: deSettings.finance.subTabs.accountingExport,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("accounting-export-panel")).toHaveAttribute(
      "data-hide-profile",
      "true",
    );
  });

  // TECH / SALES: no accounting_export.*
  it("hides the export tab for a role without export rights", () => {
    render(<ExportTabHarness canManageExports={false} />);

    expect(
      screen.getByRole("tab", { name: deSettings.finance.subTabs.fiscal }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", {
        name: deSettings.finance.subTabs.accountingExport,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("accounting-export-panel"),
    ).not.toBeInTheDocument();
  });
});

describe("FinanceSettingsTab (AUT-1007 / AUT-1067)", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(2026, 11, 6, 10, 0, 0),
    });
    mockSettings.lock_date = "2025-12-31T00:00:00.000Z";
    mockMutateAsync.mockReset();
    mockMutateAsync.mockResolvedValue(mockSettings);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // AUT-1007 Scenario 5: non-admin (e.g. SALES) sees read-only fields
  it("renders fields as read-only when canEdit is false (e.g. SALES user)", () => {
    render(<FinanceTabHarness canEdit={false} />);

    expect(
      screen.getByLabelText(deSettings.finance.fiscal.lockDate),
    ).toBeDisabled();
    expect(
      screen.getByLabelText(deSettings.finance.invoicing.prefix),
    ).toBeDisabled();
    expect(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: deSettings.finance.saveChanges }),
    ).not.toBeInTheDocument();
  });

  it("opens the settings of the legal entity named by the link (AUT-2881)", () => {
    render(
      <FinanceTabHarness canEdit={true} initialLegalEntityId="le-linked" />,
    );

    expect(mockUseFinanceSettings).toHaveBeenCalledWith("le-linked");
    expect(mockUseUpdateFinanceSettings).toHaveBeenCalledWith("le-linked");
  });

  it("omits lock_date from PATCH payload when only invoice_prefix is edited", async () => {
    render(<FinanceTabHarness canEdit={true} />);

    const prefixInput = screen.getByLabelText(
      deSettings.finance.invoicing.prefix,
    );
    fireEvent.change(prefixInput, { target: { value: "RE-2027-" } });
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        invoice_prefix: "RE-2027-",
        next_invoice_number: mockSettings.next_invoice_number,
      });
    });
  });

  it("does not send lock_date: null or an earlier date when lock_date is already set", async () => {
    render(<FinanceTabHarness canEdit={true} />);

    const lockDateInput = screen.getByLabelText(
      deSettings.finance.fiscal.lockDate,
    );
    fireEvent.change(lockDateInput, { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    expect(mockMutateAsync).not.toHaveBeenCalled();

    fireEvent.change(lockDateInput, { target: { value: "30.11.2025" } });
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("opens confirmation dialog on first lock_date set and saves after confirming", async () => {
    mockSettings.lock_date = null;
    render(<FinanceTabHarness canEdit={true} />);

    const lockDateInput = screen.getByLabelText(
      deSettings.finance.fiscal.lockDate,
    );
    fireEvent.change(lockDateInput, { target: { value: "31.10.2026" } });
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    await screen.findByRole("alertdialog");
    expect(mockMutateAsync).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: deSettings.finance.lockDialog.confirm,
      }),
    );

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        lock_date: "2026-10-31",
      });
    });
  });
  // AUT-1652
  it("shows a live preview of the next invoice number that follows typing", () => {
    render(<FinanceTabHarness canEdit={true} />);
    const preview = screen.getByTestId("invoice-number-preview");
    expect(preview).toHaveTextContent("RE-2026-1001");
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
      { target: { value: "11" } },
    );
    expect(preview).toHaveTextContent("RE-2026-0011");
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.prefix),
      { target: { value: "RE-{YYYY}-" } },
    );
    expect(preview).toHaveTextContent("RE-2026-0011");
  });

  it("AUT-2599: titles the lock section once, shows the placeholder example and no {YYYY} help line", () => {
    render(<FinanceTabHarness canEdit={true} />);
    expect(screen.getByRole("heading", { name: deSettings.finance.fiscal.title })).toBeInTheDocument();
    expect(screen.queryByText(deSettings.finance.invoicing.prefixHint)).not.toBeInTheDocument();
    expect(screen.getByLabelText(deSettings.finance.invoicing.prefix)).toHaveAttribute(
      "placeholder",
      deSettings.finance.invoicing.prefixPlaceholder,
    );
    expect(screen.getByRole("button", { name: deSettings.finance.invoicing.prefixHintLabel })).toBeInTheDocument();
  });

  it("shows a field error and does not save when the prefix is empty", () => {
    render(<FinanceTabHarness canEdit={true} />);
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.prefix),
      { target: { value: "  " } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );
    expect(
      screen.getByText(deSettings.finance.invoicing.prefixEmpty),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("invoice-number-preview"),
    ).not.toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("shows the API message at the next-number field when the number is too low", async () => {
    mockMutateAsync.mockRejectedValueOnce({
      status: 409,
      data: {
        statusCode: 409,
        code: "INVOICE_NEXT_NUMBER_TOO_LOW",
        message:
          "next_invoice_number (5) must be greater than the highest issued invoice number (10) for 2026.",
        highestIssued: "10",
      },
    });
    render(<FinanceTabHarness canEdit={true} />);
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
      { target: { value: "5" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );
    const alert = await screen.findByText(/höchste vergebene Nummer \(10\)/);
    expect(alert).toHaveAttribute("id", "next_number-error");
    // Leaving the field is no edit: the rejected number stays flagged and without preview (AUT-3494).
    fireEvent.blur(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
    );
    expect(alert).toBeInTheDocument();
    expect(
      screen.queryByTestId("invoice-number-preview"),
    ).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
      { target: { value: "11" } },
    );
    expect(
      screen.queryByText(/höchste vergebene Nummer/),
    ).not.toBeInTheDocument();
  });

  // AUT-3469
  const typeNextNumber = (value: string) => {
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.nextNumber),
      { target: { value } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );
  };

  it("saves a jump over 100 numbers only after confirming old and new number", async () => {
    render(<FinanceTabHarness canEdit={true} />);
    typeNextNumber("1423");

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("422 Nummern werden übersprungen.");
    expect(dialog).toHaveTextContent("Nächste Nummer: 1001 → 1423");
    expect(mockMutateAsync).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: deSettings.finance.jumpDialog.confirm,
      }),
    );
    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        invoice_prefix: "RE-2026-",
        next_invoice_number: 1423,
      });
    });
  });

  it("saves nothing when the jump is cancelled", async () => {
    render(<FinanceTabHarness canEdit={true} />);
    typeNextNumber("900501");
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: "Abbrechen" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("asks for the jump first and then for a changed lock date", async () => {
    mockSettings.lock_date = null;
    render(<FinanceTabHarness canEdit={true} />);
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.fiscal.lockDate),
      { target: { value: "31.10.2026" } },
    );
    typeNextNumber("2000");
    fireEvent.click(
      await screen.findByRole("button", {
        name: deSettings.finance.jumpDialog.confirm,
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: deSettings.finance.lockDialog.confirm,
      }),
    );
    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        invoice_prefix: "RE-2026-",
        next_invoice_number: 2000,
        lock_date: "2026-10-31",
      });
    });
  });

  it("rejects a next number above the limit at the field", () => {
    render(<FinanceTabHarness canEdit={true} />);
    typeNextNumber("2147483647");
    expect(
      screen.getByText(deSettings.finance.invoicing.nextNumberTooHigh),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  // AUT-1639: a lock date today or later is rejected at the field and never sent
  it.each([
    { label: "today", typed: "06.12.2026" },
    { label: "a future date", typed: "31.12.2026" },
  ])(
    "shows a field error and does not save when lock_date is $label",
    ({ typed }) => {
      mockSettings.lock_date = null;
      render(<FinanceTabHarness canEdit={true} />);

      fireEvent.change(
        screen.getByLabelText(deSettings.finance.fiscal.lockDate),
        { target: { value: typed } },
      );

      expect(screen.getByRole("alert")).toHaveTextContent(
        deSettings.finance.fiscal.lockDateNotPast,
      );
      fireEvent.submit(
        screen
          .getByRole("button", { name: deSettings.finance.saveChanges })
          .closest("form")!,
      );

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    },
  );

  it("asks for the drafts of the days the new lock date locks (AUT-2894)", async () => {
    render(<FinanceTabHarness canEdit={true} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: deSettings.finance.fiscal.previousMonthEnd,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );
    await screen.findByRole("alertdialog");
    expect(draftNoticeProps).toHaveBeenLastCalledWith({
      legalEntityId: "le-1",
      dateFrom: "2026-01-01",
      dateTo: "2026-11-30",
    });
  });

  it("names the chosen lock date in the confirmation dialog", async () => {
    mockSettings.lock_date = null;
    render(<FinanceTabHarness canEdit={true} />);

    fireEvent.change(
      screen.getByLabelText(deSettings.finance.fiscal.lockDate),
      { target: { value: "30.11.2026" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "Alle Buchungen bis einschließlich 30.11.2026 werden gesperrt.",
    );
  });

  it("fills the end of last month with the quick pick and saves it after confirming", async () => {
    mockSettings.lock_date = null;
    render(<FinanceTabHarness canEdit={true} />);

    fireEvent.click(
      screen.getByRole("button", {
        name: deSettings.finance.fiscal.previousMonthEnd,
      }),
    );
    expect(
      screen.getByLabelText(deSettings.finance.fiscal.lockDate),
    ).toHaveValue("30.11.2026");
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", {
        name: deSettings.finance.lockDialog.confirm,
      }),
    );

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ lock_date: "2026-11-30" }),
      );
    });
  });

  it("keeps saving other settings when the stored lock_date is already today or later", async () => {
    mockSettings.lock_date = "2026-12-31T00:00:00.000Z";
    render(<FinanceTabHarness canEdit={true} />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByLabelText(deSettings.finance.invoicing.prefix),
      { target: { value: "RE-X-" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        invoice_prefix: "RE-X-",
        next_invoice_number: mockSettings.next_invoice_number,
      });
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("hides the quick pick when it would move an existing lock date back", () => {
    mockSettings.lock_date = "2026-12-01T00:00:00.000Z";
    render(<FinanceTabHarness canEdit={true} />);

    expect(
      screen.queryByRole("button", {
        name: deSettings.finance.fiscal.previousMonthEnd,
      }),
    ).not.toBeInTheDocument();
  });
});

describe("FinanceSettingsTab per legal entity (AUT-1651)", () => {
  beforeEach(() => {
    mockUseFinanceSettings.mockClear();
    mockUseUpdateFinanceSettings.mockClear();
    mockMutateAsync.mockReset();
    mockMutateAsync.mockResolvedValue(mockSettings);
    mockLegalEntities = [];
  });

  afterEach(() => {
    cleanup();
    mockLegalEntities = [];
  });

  it("shows the picker with two legal entities, preselecting the entity of the loaded settings", () => {
    mockLegalEntities = [
      { id: "le-1", name: "Verkauf GmbH" },
      { id: "le-2", name: "Werkstatt GmbH" },
    ];
    mockSettings.legal_entity_id = "le-2";
    render(<FinanceTabHarness canEdit={true} />);

    expect(screen.getByTestId("finance-legal-entity-select")).toHaveTextContent(
      "Werkstatt GmbH",
    );
    expect(
      screen.getByLabelText(deSettings.finance.legalEntity.label),
    ).toBeInTheDocument();
    mockSettings.legal_entity_id = "le-1";
  });
});

describe("FinanceSettingsTab unreadable next number (AUT-3494)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  const openTab = (name: string) =>
    fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
  const nextNumber = () =>
    screen.getByLabelText(deSettings.finance.invoicing.nextNumber);

  it("survives a sub tab switch, keeps the text and still blocks saving", () => {
    render(<FinanceTabHarness canEdit={true} />);
    fireEvent.change(nextNumber(), { target: { value: "1,5" } });

    openTab(deSettings.finance.subTabs.accountingExport);
    expect(screen.getByTestId("accounting-export-panel")).toBeInTheDocument();
    openTab(deSettings.finance.subTabs.fiscal);

    expect(nextNumber()).toHaveValue("1,5");
    fireEvent.click(
      screen.getByRole("button", { name: deSettings.finance.saveChanges }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      deCommon.inputErrors.integer,
    );
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });
});
