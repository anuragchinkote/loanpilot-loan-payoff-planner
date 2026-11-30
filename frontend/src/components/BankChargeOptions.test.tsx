import { useCallback, useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BankChargeOptions } from "./BankChargeOptions";
import Calculator from "../pages/Calculator";

vi.mock("../services/analytics", () => ({
  initAnalytics: vi.fn(),
  trackEvent: vi.fn(),
  trackPageView: vi.fn(),
}));
import {
  EMPTY_BANK_CHARGE_PROFILE,
  type BankCatalogEntry,
  type BankCatalogResponse,
  type BankChargeProfile,
} from "../types/bankCatalog";
import type {
  PresetBundleResponse,
  PresetPrepaymentRuleRecord,
} from "../types/presets";

let latestProfile: BankChargeProfile = EMPTY_BANK_CHARGE_PROFILE;

function Harness() {
  const [profile, setProfile] = useState<BankChargeProfile>(EMPTY_BANK_CHARGE_PROFILE);
  const handleChange = useCallback((next: BankChargeProfile) => {
    latestProfile = next;
    setProfile(next);
  }, []);
  return (
    <>
      <BankChargeOptions profile={profile} onChange={handleChange} />
      <div data-testid="profile-state">{JSON.stringify(profile)}</div>
    </>
  );
}

function catalog(entries: BankCatalogResponse["banks"] = [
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
]): BankCatalogResponse {
  return { dataset_version: "v1", banks: entries };
}

function eligibleRule(
  overrides: Partial<PresetPrepaymentRuleRecord> = {},
): PresetPrepaymentRuleRecord {
  return {
    record_id: "test_rule",
    bank: "ICICI Bank",
    product: "Test product",
    interest_type: "fixed",
    applicability: {
      borrower_types: ["individual", "individual_with_coobligant"],
      purposes: ["non_business"],
      loan_products: ["home_loan"],
      interest_types: ["fixed"],
      sanction_date_from: "2026-01-01",
      sanction_date_to: null,
      notes: [],
    },
    provenance: {
      source_url: "https://www.icicibank.com/personal-banking/loans/home-loan/service-charges",
      supporting_source_urls: [],
      document_title: "Test source",
      retrieved_on: "2026-11-27",
      verified_on: "2026-11-27",
      effective_date: "2026-01-01",
      verification_status: "verified",
    },
    selectable: true,
    notes: [],
    exceptions: [],
    charge: {
      basis: "none",
      value: null,
      currency: "INR",
      description: "No charge",
    },
    ...overrides,
  };
}

function bundle(rules: PresetPrepaymentRuleRecord[] = [
  eligibleRule({ record_id: "fixed_home_loan" }),
  eligibleRule({
    record_id: "floating_home_variants",
    interest_type: "floating",
    applicability: {
      borrower_types: ["individual"],
      purposes: ["non_business"],
      loan_products: [
        "home_loan",
        "home_improvement_loan",
        "land_loan",
        "money_saver_loan",
      ],
      interest_types: ["floating"],
      sanction_date_from: "2026-01-01",
      sanction_date_to: null,
      notes: [],
    },
    charge: {
      basis: "percent_of_prepaid_amount",
      value: "2",
      currency: "INR",
      description: "2% of prepayment",
    },
  }),
]): PresetBundleResponse {
  return {
    dataset_version: "v1",
    rates: { version: "v1", records: [] },
    prepayment_rules: { version: "v1", records: rules },
    regulatory: { version: "v1", records: [] },
  };
}

type FetchSetup = {
  catalogBody?: unknown;
  bundleBody?: unknown;
  catalogStatus?: number;
  bundleStatus?: number;
  catalogPromise?: Promise<unknown>;
  bundlePromise?: Promise<unknown>;
};

function installFetch(setup: FetchSetup = {}) {
  const calls: string[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      calls.push(url);
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");

      if (url.endsWith("/api/v1/presets/banks")) {
        const body = setup.catalogPromise
          ? await setup.catalogPromise
          : setup.catalogBody ?? catalog();
        const status = setup.catalogStatus ?? 200;
        return {
          ok: status >= 200 && status < 300,
          status,
          json: async () => body,
        } as Response;
      }
      if (url.endsWith("/api/v1/presets")) {
        const body = setup.bundlePromise
          ? await setup.bundlePromise
          : setup.bundleBody ?? bundle();
        const status = setup.bundleStatus ?? 200;
        return {
          ok: status >= 200 && status < 300,
          status,
          json: async () => body,
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

const optionValues = (select: HTMLElement): string[] =>
  Array.from(select.querySelectorAll("option")).map((option) => option.textContent ?? "");

async function selectByLabel(label: string, value: string) {
  await userEvent.setup().selectOptions(screen.getByLabelText(label), value);
}

beforeEach(() => {
  latestProfile = EMPTY_BANK_CHARGE_PROFILE;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("BankChargeOptions", () => {
  it("is collapsed, unchecked, and fetches nothing by default", () => {
    const { calls } = installFetch();
    render(<Harness />);

    expect(screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i })).not.toBeChecked();
    expect(screen.queryByTestId("bank-charge-options")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("enables and disables the option, clearing the profile on disable", async () => {
    const { calls } = installFetch();
    render(<Harness />);
    const checkbox = screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i });

    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    await screen.findByLabelText("Bank");
    expect(calls.some((url) => url.endsWith("/api/v1/presets/banks"))).toBe(true);

    await userEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByTestId("bank-charge-options")).not.toBeInTheDocument();
    expect(latestProfile).toEqual(EMPTY_BANK_CHARGE_PROFILE);
    expect(calls.some((url) => url.endsWith("/api/v1/presets/match"))).toBe(false);
  });

  it("shows a loading state before the catalog resolves", async () => {
    const deferred: { resolve?: (value: unknown) => void } = {};
    const catalogPromise = new Promise<unknown>((resolve) => {
      deferred.resolve = resolve;
    });
    installFetch({ catalogPromise });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    expect(await screen.findByText("Finding supported lenders…")).toBeInTheDocument();

    deferred.resolve?.(catalog());
    await screen.findByLabelText("Bank");
  });

  it("renders an empty-catalog explanation without bank options", async () => {
    installFetch({ catalogBody: { dataset_version: "v1", banks: [] } });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    expect(
      await screen.findByText(/We don't have published charge information for any lender right now/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Bank")).not.toBeInTheDocument();
  });

  it("shows an actionable error and retries instead of treating failure as empty", async () => {
    const { calls } = installFetch({ catalogStatus: 500 });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The lender list is temporarily unavailable",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);
        const body = url.endsWith("/api/v1/presets/banks") ? catalog() : bundle();
        return { ok: true, status: 200, json: async () => body } as Response;
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: /Try again/i }));
    await screen.findByLabelText("Bank");
    expect(calls.filter((url) => url.endsWith("/api/v1/presets/banks"))).toHaveLength(1);
  });

  it("sources bank options from the API response and uses stable IDs internally", async () => {
    const twoBanks = catalog([
      {
        bank_id: "first_bank",
        display_name: "First Bank",
        aliases: ["First Banking"],
        supported_loan_products: ["home_loan"],
        supported_interest_types: ["fixed"],
      },
      {
        bank_id: "second_bank",
        display_name: "Second Bank",
        aliases: ["Second Banking"],
        supported_loan_products: ["home_loan"],
        supported_interest_types: ["fixed"],
      },
    ]);
    const rules = [
      eligibleRule({ record_id: "first_rule", bank: "First Bank" }),
      eligibleRule({ record_id: "second_rule", bank: "Second Bank" }),
    ];
    installFetch({ catalogBody: twoBanks, bundleBody: bundle(rules) });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    const bankSelect = await screen.findByLabelText("Bank");
    expect(optionValues(bankSelect)).toEqual(["Choose one", "First Bank", "Second Bank"]);

    await selectByLabel("Bank", "second_bank");
    expect(latestProfile.bankId).toBe("second_bank");
    expect(latestProfile.bank).toBe("Second Bank");
  });

  it("does not derive options from non-selectable, unverified, or unsupported rules", async () => {
    const base = eligibleRule();
    const rules = [
      eligibleRule({ record_id: "not_selectable", selectable: false }),
      eligibleRule({
        record_id: "unverified",
        provenance: { ...base.provenance, verification_status: "unknown" },
      }),
      eligibleRule({
        record_id: "unsupported_basis",
        charge: {
          basis: "bank_policy",
          value: null,
          currency: "INR",
          description: "Refer to bank policy",
        },
      }),
    ];
    installFetch({ bundleBody: bundle(rules) });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "icici_bank");

    expect(optionValues(screen.getByLabelText("Loan product"))).toEqual(["Choose one"]);
  });

  it("clears dependent fields when the bank changes", async () => {
    installFetch();
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "icici_bank");
    await selectByLabel("Loan product", "home_loan");
    await selectByLabel("Interest type", "fixed");
    await selectByLabel("Borrower type", "individual");
    await selectByLabel("Loan purpose", "non_business");
    await userEvent.type(screen.getByLabelText("Loan sanction date"), "2026-02-01");

    expect(latestProfile.interestType).toBe("fixed");
    await selectByLabel("Bank", "");
    expect(latestProfile.bankId).toBe("");
    expect(latestProfile.loanProduct).toBe("");
    expect(latestProfile.interestType).toBe("");
    expect(latestProfile.borrowerType).toBe("");
    expect(latestProfile.purpose).toBe("");
    expect(latestProfile.sanctionDate).toBe("");
    expect(screen.queryByLabelText("Interest type")).not.toBeInTheDocument();
  });

  it("prevents product/interest combinations that are not grounded in rule data", async () => {
    installFetch();
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "icici_bank");
    await selectByLabel("Loan product", "home_improvement_loan");

    const interestSelect = await screen.findByLabelText("Interest type");
    expect(optionValues(interestSelect)).toEqual([
      "Choose one",
      "Floating / adjustable rate",
    ]);
    expect(optionValues(interestSelect)).not.toContain("Fixed rate");

    await selectByLabel("Loan product", "home_loan");
    await selectByLabel("Interest type", "fixed");
    await selectByLabel("Loan product", "land_loan");
    expect(latestProfile.interestType).toBe("");
    expect(optionValues(screen.getByLabelText("Interest type"))).not.toContain("Fixed rate");
  });

  it("clears borrower, purpose, and sanction date when interest type changes", async () => {
    installFetch();
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "icici_bank");
    await selectByLabel("Loan product", "home_loan");
    await selectByLabel("Interest type", "fixed");
    await selectByLabel("Borrower type", "individual");
    await selectByLabel("Loan purpose", "non_business");
    await userEvent.type(screen.getByLabelText("Loan sanction date"), "2026-02-01");

    await selectByLabel("Interest type", "floating");
    expect(latestProfile.borrowerType).toBe("");
    expect(latestProfile.purpose).toBe("");
    expect(latestProfile.sanctionDate).toBe("");
  });

  it("asks for borrower, purpose, and sanction date only when rule data requires them", async () => {
    const noDateEntry: BankCatalogEntry = {
      bank_id: "no_date_bank",
      display_name: "No Date Bank",
      aliases: ["No Date Bank"],
      supported_loan_products: ["home_loan"],
      supported_interest_types: ["fixed"],
    };
    const noDateRule = eligibleRule({
      record_id: "no_date_rule",
      bank: "No Date Bank",
      applicability: {
        borrower_types: ["individual"],
        purposes: ["non_business"],
        loan_products: ["home_loan"],
        interest_types: ["fixed"],
        sanction_date_from: null,
        sanction_date_to: null,
        notes: [],
      },
    });
    installFetch({
      catalogBody: catalog([noDateEntry]),
      bundleBody: bundle([noDateRule]),
    });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "no_date_bank");
    await selectByLabel("Loan product", "home_loan");
    await selectByLabel("Interest type", "fixed");

    expect(optionValues(screen.getByLabelText("Borrower type"))).toEqual([
      "Choose one",
      "Individual",
    ]);
    expect(optionValues(screen.getByLabelText("Loan purpose"))).toEqual([
      "Choose one",
      "Non-business / personal",
    ]);
    expect(screen.queryByLabelText("Loan sanction date")).not.toBeInTheDocument();
  });

  it("does not ask for borrower or purpose when rule data does not require them", async () => {
    const unrestrictedRule = eligibleRule({
      record_id: "unrestricted_rule",
      bank: "No Restrictions Bank",
      applicability: {
        borrower_types: [],
        purposes: [],
        loan_products: ["home_loan"],
        interest_types: ["fixed"],
        sanction_date_from: null,
        sanction_date_to: null,
        notes: [],
      },
    });
    installFetch({
      catalogBody: catalog([
        {
          bank_id: "no_restrictions_bank",
          display_name: "No Restrictions Bank",
          aliases: ["No Restrictions Bank"],
          supported_loan_products: ["home_loan"],
          supported_interest_types: ["fixed"],
        },
      ]),
      bundleBody: bundle([unrestrictedRule]),
    });
    render(<Harness />);

    await userEvent.click(screen.getByRole("checkbox"));
    await selectByLabel("Bank", "no_restrictions_bank");
    await selectByLabel("Loan product", "home_loan");
    await selectByLabel("Interest type", "fixed");

    expect(screen.queryByLabelText("Borrower type")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Loan purpose")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Loan sanction date")).not.toBeInTheDocument();
  });

  it("adds the optional section to the Calculator without fetching by default", () => {
    const { calls } = installFetch();
    render(<Calculator />);

    expect(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("bank-charge-options")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});
