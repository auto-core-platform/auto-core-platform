import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import deSettings from "../../../../../locales/de/settings.json";
import { accessForRole } from "@/access/test-access";
import type { FixtureRole } from "@/access/role-permissions";
import { LaborCategoriesTab } from "./LaborCategoriesTab";

const mocks = vi.hoisted(() => ({ role: "OWNER", update: vi.fn(), storedCostRate: 42.5 }));

vi.mock("@/access/use-access", () => ({
  useAccess: () => accessForRole(mocks.role as FixtureRole),
}));

vi.mock("@/api/labor", () => ({
  useLaborCategories: () => ({
    data: {
      data: [
        {
          id: "category-1",
          name: "Engine",
          description: null,
          sort_order: 1,
          parent_id: null,
          default_hourly_rate: null,
          default_internal_cost_rate: mocks.storedCostRate,
          is_active: true,
          children: [],
        },
      ],
    },
    isLoading: false,
    isError: false,
  }),
  useCreateLaborCategory: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateLaborCategory: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteLaborCategory: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const addDialog = deSettings.labor.categories.addDialog;

function openEdit() {
  render(<LaborCategoriesTab />);
  fireEvent.click(screen.getByRole("button", { name: "Engine" }));
}

describe("LaborCategoriesTab", () => {
  beforeEach(() => {
    mocks.role = "OWNER";
    mocks.update.mockReset();
  });

  it("AUT-4413: WHEN a member with the cost right edits a category THEN the internal cost rate is saved", async () => {
    openEdit();
    const field = screen.getAllByLabelText(addDialog.costRate).at(-1)!;
    expect(field).toHaveValue("42,5");
    fireEvent.change(field, { target: { value: "48,00" } });
    fireEvent.click(screen.getByRole("button", { name: deSettings.labor.categories.editDialog.submit }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith({
        id: "category-1",
        data: expect.objectContaining({ default_internal_cost_rate: 48 }),
      }),
    );
  });

  it("AUT-4413: WHEN the cost rate is unreadable THEN the error names the cost rate and nothing is saved", () => {
    openEdit();
    fireEvent.change(screen.getAllByLabelText(addDialog.costRate).at(-1)!, { target: { value: "x" } });
    expect(screen.getByRole("alert")).toHaveTextContent(deSettings.labor.categories.invalidCostRate);
    fireEvent.click(screen.getByRole("button", { name: deSettings.labor.categories.editDialog.submit }));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("AUT-4413: WHEN a member without the cost right edits a category THEN no cost rate is shown or sent", async () => {
    mocks.role = "SALES";
    openEdit();
    expect(screen.queryByLabelText(addDialog.costRate)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: deSettings.labor.categories.editDialog.submit }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][0].data).not.toHaveProperty("default_internal_cost_rate");
  });

  it("shows the not-set label when a category has no default hourly rate", () => {
    render(<LaborCategoriesTab />);

    expect(screen.getByText(deSettings.labor.categories.notSet)).toBeInTheDocument();
  });

  it("opens delete confirmation dialog when clicking the row delete button", () => {
    render(<LaborCategoriesTab />);

    const deleteBtn = screen.getByRole("button", {
      name: deSettings.labor.categories.tree.deleteAria.replace("{{name}}", "Engine"),
    });
    expect(deleteBtn).toBeInTheDocument();

    fireEvent.click(deleteBtn);
    expect(
      screen.getByText(deSettings.labor.categories.deleteDialog.title),
    ).toBeInTheDocument();
  });

  it("uses a realistic placeholder and explains the default hourly rate", () => {
    render(<LaborCategoriesTab />);

    expect(screen.getByLabelText(deSettings.labor.categories.addDialog.defaultRate)).toHaveAttribute(
      "placeholder",
      "z. B. 115,00",
    );
    expect(
      screen.getByRole("button", { name: deSettings.labor.categories.addDialog.defaultRateInfoAria }),
    ).toBeInTheDocument();
  });
});
