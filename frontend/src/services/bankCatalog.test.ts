import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL } from "../config";
import type { BankCatalogResponse } from "../types/bankCatalog";
import type { PresetBundleResponse } from "../types/presets";
import { ApiError, fetchBankCatalog, fetchPresetBundle } from "./api";

const CATALOG_URL = `${API_BASE_URL}/api/v1/presets/banks`;
const PRESETS_URL = `${API_BASE_URL}/api/v1/presets`;

function catalogResponse(): BankCatalogResponse {
  return {
    dataset_version: "v1",
    banks: [
      {
        bank_id: "icici_bank",
        display_name: "ICICI Bank",
        aliases: ["ICICI Bank"],
        supported_loan_products: [
          "home_loan",
          "home_improvement_loan",
          "land_loan",
          "money_saver_loan",
        ],
        supported_interest_types: ["fixed", "floating"],
      },
    ],
  };
}

function presetBundle(): PresetBundleResponse {
  return {
    dataset_version: "v1",
    rates: { version: "v1", records: [] },
    prepayment_rules: { version: "v1", records: [] },
    regulatory: { version: "v1", records: [] },
  };
}

function installFetch(handlers: Record<string, unknown>) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (!(url in handlers)) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: `Unexpected URL: ${url}` }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => handlers[url],
      } as Response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchBankCatalog", () => {
  it("gets the server-owned catalog without sending a body", async () => {
    const response = catalogResponse();
    const fetchMock = installFetch({ [CATALOG_URL]: response });

    await expect(fetchBankCatalog()).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(CATALOG_URL);
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ Accept: "application/json" });
  });

  it("accepts an empty catalog without treating it as an error", async () => {
    const response: BankCatalogResponse = { dataset_version: "v1", banks: [] };
    installFetch({ [CATALOG_URL]: response });

    await expect(fetchBankCatalog()).resolves.toEqual(response);
  });

  it("rejects a failed catalog response instead of returning an empty list", async () => {
    const fetchMock = vi.fn(
      async (): Promise<Response> =>
        ({ ok: false, status: 500, json: async () => ({}) }) as Response,
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchBankCatalog()).rejects.toMatchObject({
      kind: "server",
      status: 500,
    } satisfies Partial<ApiError>);
  });

  it("rejects catalog values outside the current frontend preset types", async () => {
    const invalid = catalogResponse();
    invalid.banks[0].supported_loan_products = ["unsupported_product" as never];
    installFetch({ [CATALOG_URL]: invalid });

    await expect(fetchBankCatalog()).rejects.toMatchObject({
      kind: "server",
    } satisfies Partial<ApiError>);
  });
});

describe("fetchPresetBundle", () => {
  it("gets the read-only preset bundle used to derive valid combinations", async () => {
    const response = presetBundle();
    const fetchMock = installFetch({ [PRESETS_URL]: response });

    await expect(fetchPresetBundle()).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(PRESETS_URL);
    expect(init?.method).toBe("GET");
  });

  it("rejects a malformed preset bundle response", async () => {
    installFetch({ [PRESETS_URL]: { dataset_version: "v1" } });

    await expect(fetchPresetBundle()).rejects.toMatchObject({
      kind: "server",
    } satisfies Partial<ApiError>);
  });
});
