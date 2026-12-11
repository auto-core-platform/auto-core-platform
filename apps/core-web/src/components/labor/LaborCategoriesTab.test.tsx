import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import deSettings from "../../../../../locales/de/settings.json";
import { LaborCategoriesTab } from "./LaborCategoriesTab";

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
          is_active: true,
          children: [],
        },
      ],
    },
    isLoading: false,
    isError: false,
  }),
  useCreateLaborCategory: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateLaborCategory: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteLaborCategory: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe("LaborCategoriesTab", () => {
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
