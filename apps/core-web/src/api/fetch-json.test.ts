// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerGermanUiForTests } from "@/test/german-ui";
import { fetchJsonWithAuth } from "./api-error";

vi.mock("@/lib/firebase", () => ({ firebaseAuth: null }));
vi.mock("@/lib/runtime-flags", () => ({
  isE2ETestTokenAuthEnabled: () => false,
  getE2ETestToken: () => null,
}));

registerGermanUiForTests();

afterEach(() => vi.unstubAllGlobals());

describe("fetchJsonWithAuth", () => {
  it("returns success JSON and forwards request options", async () => {
    const payload = { id: "created-record" };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(payload));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchJsonWithAuth("/api/bays", "Create failed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bay 1" }),
    });

    expect(result).toEqual(payload);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bays");
    expect(options.method).toBe("POST");
    expect(options.body).toBe(JSON.stringify({ name: "Bay 1" }));
    expect(options.headers.get("Content-Type")).toBe("application/json");
  });

  it("uses the HTTP status translation instead of raw backend error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { message: "Original backend message" },
            { status: 409 },
          ),
        ),
    );

    await expect(fetchJsonWithAuth("/api/bays", "Fallback")).rejects.toThrow(
      "Die Anfrage steht im Konflikt mit dem aktuellen Stand.",
    );
  });

  it.each([{}, { message: "" }, null])(
    "uses the HTTP status translation for %j",
    async (body) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json(body, { status: 500 })),
      );

      await expect(
        fetchJsonWithAuth("/api/bays", "Original fallback"),
      ).rejects.toThrow("Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    },
  );

  it("uses the HTTP status translation when the error response is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("upstream unavailable", { status: 502 }),
        ),
    );

    await expect(
      fetchJsonWithAuth("/api/bays", "Original fallback"),
    ).rejects.toThrow("Ein verbundener Dienst hat nicht korrekt geantwortet. Bitte versuchen Sie es erneut.");
  });

  it("preserves success-body parsing failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not JSON")));

    await expect(
      fetchJsonWithAuth("/api/bays", "Fallback"),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  it("returns undefined for 204 No Content with an empty Response body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    );

    await expect(
      fetchJsonWithAuth("/api/saved-views/v1?version=1", "Delete failed", {
        method: "DELETE",
      }),
    ).resolves.toBeUndefined();
  });

  it("returns undefined for 200 OK with an empty Response body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 200 })),
    );

    await expect(
      fetchJsonWithAuth("/api/saved-views/v1?version=1", "Delete failed", {
        method: "DELETE",
      }),
    ).resolves.toBeUndefined();
  });
});
