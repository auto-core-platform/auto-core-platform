import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJsonWithAuth } from "@/api/api-error";
import { deVehicles } from "@/test/de-vehicles";
import { HuAuServiceDatesDialog } from "./HuAuServiceDatesDialog";

vi.mock("@/api/api-error", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/api-error")>()),
  fetchJsonWithAuth: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const texts = deVehicles.huAu.convert;
const row = (id: string, plate: string) => ({
  notice_id: id,
  vehicle_id: `vehicle-${id}`,
  plate,
  vehicle: "VW Golf",
  customer_name: "Erika Muster",
  due_date: "2027-05-31",
  due_mileage: null,
  external_ref: `REF-${id}`,
  title: "Service",
  note: null,
});

const onClose = vi.fn();

function renderDialog() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <HuAuServiceDatesDialog onClose={onClose} />
    </QueryClientProvider>,
  );
}

const submit = (count: number) =>
  screen.getByRole("button", {
    name: (count === 1 ? texts.submit_one : texts.submit_other).replace(
      "{{count}}",
      String(count),
    ),
  });

describe("HuAuServiceDatesDialog (AUT-4309)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("WHEN dates are picked THEN exactly these are converted and the result is shown", async () => {
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (path) =>
      String(path).includes("/convert")
        ? { converted: 1, skipped: 1 }
        : {
            data: [
              row("n1", "M-AB 1"),
              row("n2", "M-AB 2"),
              row("n3", "M-AB 3"),
            ],
            total: 7,
          },
    );
    renderDialog();

    expect(await screen.findByText("M-AB 1 · VW Golf")).toBeInTheDocument();
    expect(
      screen.getByText(
        texts.shownOf.replace("{{shown}}", "3").replace("{{total}}", "7"),
      ),
    ).toBeInTheDocument();
    expect(submit(0)).toBeDisabled();
    expect(screen.getByText(texts.noneSelected)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: texts.selectAll }));
    expect(submit(3)).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /M-AB 3/ }));
    fireEvent.click(submit(2));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fetchJsonWithAuth).toHaveBeenCalledWith(
      "/api/vehicles/hu-au/service-dates/convert",
      expect.any(String),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ notice_ids: ["n1", "n2"] }),
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      "1 Termin übernommen · 1 übersprungen",
    );
  });

  it("WHEN a search hides a picked date THEN it is not converted with the rest", async () => {
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (path) =>
      String(path).includes("search=REF-n2")
        ? { data: [row("n2", "M-AB 2")], total: 1 }
        : { data: [row("n1", "M-AB 1"), row("n2", "M-AB 2")], total: 2 },
    );
    renderDialog();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: texts.selectAll }),
    );

    fireEvent.change(screen.getByRole("searchbox", { name: texts.search }), {
      target: { value: "REF-n2" },
    });

    await waitFor(() =>
      expect(screen.queryByText("M-AB 1 · VW Golf")).not.toBeInTheDocument(),
    );
    expect(submit(1)).toBeEnabled();
  });

  it("WHEN all shown dates are ticked during a search THEN hidden picks stay", async () => {
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (path) =>
      String(path).includes("search=REF-n2")
        ? { data: [row("n2", "M-AB 2")], total: 1 }
        : { data: [row("n1", "M-AB 1"), row("n2", "M-AB 2")], total: 2 },
    );
    renderDialog();
    fireEvent.click(await screen.findByRole("checkbox", { name: /M-AB 1/ }));
    const search = screen.getByRole("searchbox", { name: texts.search });
    fireEvent.change(search, { target: { value: "REF-n2" } });
    await waitFor(() =>
      expect(screen.queryByText("M-AB 1 · VW Golf")).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: texts.selectAll }));

    fireEvent.change(search, { target: { value: "" } });

    await waitFor(() => expect(submit(2)).toBeEnabled());
  });

  it("WHEN there is nothing to convert THEN it says so", async () => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ data: [], total: 0 });
    renderDialog();

    expect(await screen.findByText(texts.empty)).toBeInTheDocument();
    expect(submit(0)).toBeDisabled();
  });

  it("WHEN loading fails THEN an alert offers a retry", async () => {
    vi.mocked(fetchJsonWithAuth)
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ data: [], total: 0 });
    renderDialog();
    expect(screen.getByRole("status")).toHaveTextContent(texts.loading);

    expect(await screen.findByRole("alert")).toHaveTextContent(texts.loadError);
    fireEvent.click(screen.getByRole("button", { name: texts.retry }));

    expect(await screen.findByText(texts.empty)).toBeInTheDocument();
  });

  it("WHEN the conversion fails THEN the dialog stays open with an error", async () => {
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (path) => {
      if (String(path).includes("/convert")) throw new Error(texts.failed);
      return { data: [row("n1", "M-AB 1")], total: 1 };
    });
    renderDialog();
    fireEvent.click(await screen.findByRole("checkbox", { name: /M-AB 1/ }));

    fireEvent.click(submit(1));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(texts.failed));
    expect(onClose).not.toHaveBeenCalled();
  });
});
