/**
 * Contracttests voor de API-client.
 *
 * Deze leggen de clientkant vast van hetzelfde sync-contract dat de backend aan de andere kant
 * moet leveren: de aangehaalde `If-Match`, de envelope die terugkomt uit PUT, `currentRevision`
 * op een 409 en `problems` op een 422. Precies dat contract liep bij de overstap naar MarsPA
 * stuk zonder dat iets het merkte — de fout zat aan de serverkant, maar hier was niets dat hem
 * ving.
 *
 * `client.ts` leest `import.meta.env` bij het laden van de module, dus elke test stelt de
 * omgeving in en importeert daarna pas.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FinancialState } from "../domain/types";

const BASE = "https://api.example.test";

async function loadClient(env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", env.VITE_API_BASE_URL ?? "");
  vi.stubEnv("VITE_API_KEY", env.VITE_API_KEY ?? "");
  vi.stubEnv("VITE_BACKEND_LOGIC", env.VITE_BACKEND_LOGIC ?? "");
  return import("./client");
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

const emptyState = { schemaVersion: 1 } as unknown as FinancialState;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("zonder backend", () => {
  it("weigert te laden in plaats van stilletjes lege data te leveren", async () => {
    const client = await loadClient();

    // Cruciaal: nooit stil mockdata teruggeven — dan overschrijft elke page-load de
    // lokaal opgeslagen gegevens.
    await expect(client.fetchState()).rejects.toBeInstanceOf(client.LocalStorageFallbackError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("meldt dat er geen backend is", async () => {
    const client = await loadClient();
    expect(client.HAS_BACKEND).toBe(false);
  });
});

describe("fetchState", () => {
  it("haalt de envelope op en stuurt de API-sleutel mee", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ revision: 7, updatedAt: "2026-08-28T00:00:00Z", state: emptyState }),
    );
    const client = await loadClient({ VITE_API_BASE_URL: BASE, VITE_API_KEY: "geheim" });

    const envelope = await client.fetchState();

    expect(envelope.revision).toBe(7);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BASE}/api/state`);
    expect((init.headers as Record<string, string>)["X-Api-Key"]).toBe("geheim");
  });

  it("laat een mislukte load falen in plaats van hem te verzwijgen", async () => {
    fetchMock.mockResolvedValue(new Response("nee", { status: 500 }));
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    await expect(client.fetchState()).rejects.toBeInstanceOf(client.ApiError);
  });
});

describe("saveState", () => {
  it("stuurt de revisie als aangehaalde If-Match en leest de envelope terug", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ revision: 8, updatedAt: "2026-08-28T00:00:00Z", state: emptyState }),
    );
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    const envelope = await client.saveState(emptyState, 7);

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>)["If-Match"]).toBe('"7"');

    // De client zet zijn state rechtstreeks uit dit antwoord. Kwam alleen een revisienummer
    // terug, dan wiste hij het scherm zonder één foutmelding.
    expect(envelope.revision).toBe(8);
    expect(envelope.state).toBeDefined();
  });

  it("geeft de actuele revisie door bij een conflict", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: "revision_conflict", currentRevision: 12 },
        { status: 409 },
      ),
    );
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    await expect(client.saveState(emptyState, 7)).rejects.toMatchObject({ currentRevision: 12 });
  });

  it("toont de validatieproblemen die de server teruggeeft", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: "validation_failed", problems: ["rente moet een fractie zijn"] },
        { status: 422 },
      ),
    );
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    await expect(client.saveState(emptyState, 7)).rejects.toThrow(/rente moet een fractie zijn/);
  });

  it("valt terug op lokaal opslaan wanneer de backend onbereikbaar is", async () => {
    fetchMock.mockRejectedValue(new TypeError("network"));
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    await expect(client.saveState(emptyState, 7))
      .rejects.toBeInstanceOf(client.LocalStorageFallbackError);
  });
});

describe("deriveState", () => {
  it("laat de server rekenen zonder het document op te slaan", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ dashboard: { incomePerMonth: 4500 } }));
    const client = await loadClient({ VITE_API_BASE_URL: BASE });

    const bundle = await client.deriveState(emptyState);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BASE}/api/derive`);
    expect(init.method).toBe("POST");
    expect(bundle.dashboard.incomePerMonth).toBe(4500);
  });

  it("staat aan zodra er een backend is, tenzij expliciet uitgezet", async () => {
    const on = await loadClient({ VITE_API_BASE_URL: BASE });
    expect(on.USE_BACKEND_LOGIC).toBe(true);

    const off = await loadClient({ VITE_API_BASE_URL: BASE, VITE_BACKEND_LOGIC: "off" });
    expect(off.USE_BACKEND_LOGIC).toBe(false);
  });
});

describe("authenticatie", () => {
  it("stuurt de gedeelde sleutel wanneer er geen sessie is", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ revision: 1, updatedAt: "", state: emptyState }));
    const client = await loadClient({ VITE_API_BASE_URL: BASE, VITE_API_KEY: "gedeeld" });

    await client.fetchState();

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["X-Api-Key"]).toBe("gedeeld");
    expect(headers.Authorization).toBeUndefined();
  });

  it("stuurt een bearer-token zodra er een tokenbron is, en dan niet meer de sleutel", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ revision: 1, updatedAt: "", state: emptyState }));
    const client = await loadClient({ VITE_API_BASE_URL: BASE, VITE_API_KEY: "gedeeld" });
    const auth = await import("./auth");
    auth.setAccessTokenProvider(() => "jwt-abc");

    await client.fetchState();

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer jwt-abc");
    // Nooit allebei: anders leunt een verlopen sessie stilletjes terug op de gedeelde sleutel
    // en merkt niemand dat de nieuwe route stuk is.
    expect(headers["X-Api-Key"]).toBeUndefined();

    auth.resetAccessTokenProvider();
  });

  it("stuurt niets wanneer de tokenbron geen sessie heeft", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ revision: 1, updatedAt: "", state: emptyState }));
    const client = await loadClient({ VITE_API_BASE_URL: BASE, VITE_API_KEY: "gedeeld" });
    const auth = await import("./auth");
    auth.setAccessTokenProvider(() => null);

    await client.fetchState();

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers["X-Api-Key"]).toBeUndefined();

    auth.resetAccessTokenProvider();
  });
});
