import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import deSettings from "../../../../../locales/de/settings.json";
import { LaborCategoriesTab } from "./LaborCategoriesTab";

const access = vi.hoisted(() => ({ role: "ADMIN" as string }))
vi.mock("@/access/use-access", async () => {
  const { accessForRole } = await import("@/access/test-access")
  return { useAccess: () => accessForRole(access.role as never) }
})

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
  afterEach(() => {
    access.role = "ADMIN";
  });

  it("WHEN the member lacks labor.category.manage THEN the tree is read-only without add form", () => {
    access.role = "ACCOUNTING";
    render(<LaborCategoriesTab />);
    expect(screen.getByTestId("labor-categories-read-only")).toHaveTextContent("Engine");
    expect(screen.queryByText(deSettings.labor.categories.addDialog.title)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Engine/ })).not.toBeInTheDocument();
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
});
