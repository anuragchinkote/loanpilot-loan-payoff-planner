import { Link } from "react-router-dom";
import { CalculatorCta } from "../components/CalculatorCta";
import { Section, StaticPage, listItem, paragraph, strong } from "../components/StaticPage";
import { usePageMeta } from "../hooks/usePageMeta";
import { moneyText } from "../utils/format";

const LOAN = {
  balance: "5000000",
  rate: "8.5",
  tenure: 240,
  instalment: "43392",
};

const BASELINE = {
  interest: "5413554.31",
  totalPaid: "10413554.31",
  months: 240,
};

function duration(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${rest} ${rest === 1 ? "month" : "months"}`;
  if (rest === 0) return `${years} ${years === 1 ? "year" : "years"}`;
  return `${years} years ${rest} months`;
}

interface ExampleTableProps {
  caption: string;
  headers: string[];
  rows: {
    label: string;
    values: string[];
    emphasis?: boolean;
    emphasisIndex?: number;
  }[];
}

function GrossSavingsNote() {
  return (
    <p className="mt-2 font-body-sm text-body-sm text-on-surface-variant">
      Interest saved is gross, before any prepayment charge.
    </p>
  );
}

function TryThisScenario() {
  return (
    <p className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-outline-variant pt-4 font-body-sm text-body-sm text-on-surface-variant">
      <Link
        to="/"
        className="font-semibold text-primary underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        Try this scenario with your own loan details.
      </Link>
      <span>Use the shared setup above, then choose the same strategy.</span>
    </p>
  );
}

function ExampleTable({ caption, headers, rows }: ExampleTableProps) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="max-w-full overflow-x-auto border border-outline-variant bg-surface-container-lowest focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
    >
      <table className="w-full min-w-[32rem] border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b-2 border-primary bg-surface-container-low">
            {headers.map((header, index) => (
              <th
                key={header}
                scope="col"
                className={`px-3 py-2.5 font-label-md text-label-md font-semibold ${
                  index === 0 ? "text-on-surface" : "text-right text-on-surface-variant"
                }`}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-outline-variant font-body-md text-body-md">
          {rows.map((row) => (
            <tr key={row.label} className="bg-surface-container-lowest">
              <th scope="row" className="px-3 py-2.5 font-medium text-on-surface">
                {row.label}
              </th>
              {row.values.map((value, index) => (
                <td
                  key={index}
                  className={`px-3 py-2.5 text-right tabular-nums ${
                    row.emphasis && index === (row.emphasisIndex ?? row.values.length - 1)
                      ? "font-bold text-primary"
                      : "text-on-surface-variant"
                  }`}
                >
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PrepaymentWorkedExamples() {
  usePageMeta(
    "Worked Loan Prepayment Examples on a ₹50 Lakh Loan | LoanPilot",
    "See worked numbers for extra monthly payments, lump sums at different months, a 15-year payoff target, and combined prepayments on a ₹50 lakh loan at 8.5%.",
  );

  return (
    <StaticPage
      title="Worked Loan Prepayment Examples"
      intro="Prepayment articles often say you can “save lakhs”. This page shows the actual figures LoanPilot's engine produces for one fixed loan, so you can see what changes, what does not, and how much the timing matters. Every example uses the setup below, and every saving shown is before prepayment charges. On a phone, swipe each table sideways to see every column."
    >
      <Section title="The loan used in every example">
        <aside
          role="region"
          aria-label="Shared loan setup for every example"
          className="border-l-4 border-primary bg-surface-container-low p-4 sm:p-5"
        >
          <p className="mb-3 font-label-md text-label-md font-semibold uppercase tracking-widest text-primary">
            Same loan in every example
          </p>
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            <div>
              <dt className="font-label-sm text-label-sm text-on-surface-variant">Outstanding principal</dt>
              <dd className="font-body-md text-body-md font-semibold tabular-nums text-on-surface">
                {moneyText(LOAN.balance)} (₹50 lakh)
              </dd>
            </div>
            <div>
              <dt className="font-label-sm text-label-sm text-on-surface-variant">Annual interest rate</dt>
              <dd className="font-body-md text-body-md font-semibold tabular-nums text-on-surface">
                {LOAN.rate}%
              </dd>
            </div>
            <div>
              <dt className="font-label-sm text-label-sm text-on-surface-variant">Remaining tenure</dt>
              <dd className="font-body-md text-body-md font-semibold tabular-nums text-on-surface">
                {LOAN.tenure} months (20 years)
              </dd>
            </div>
            <div>
              <dt className="font-label-sm text-label-sm text-on-surface-variant">Monthly instalment</dt>
              <dd className="font-body-md text-body-md font-semibold tabular-nums text-on-surface">
                {moneyText(LOAN.instalment)}/mo
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-label-sm text-label-sm text-on-surface-variant">Interest model</dt>
              <dd className="font-body-md text-body-md font-semibold text-on-surface">
                Fixed-rate monthly calculation — see the{" "}
                <Link to="/assumptions" className={strong}>
                  assumptions page
                </Link>
              </dd>
            </div>
          </dl>
          <p className="mt-4 border-t border-outline-variant pt-3 font-body-sm text-body-sm text-on-surface-variant">
            Modelled baseline: {BASELINE.months} months · {moneyText(BASELINE.interest)} interest ·{" "}
            {moneyText(BASELINE.totalPaid)} total paid. These numbers are specific to this loan, not
            a general promise.
          </p>
        </aside>
        <p className={paragraph}>
          <strong className={strong}>{moneyText(LOAN.instalment)} is the rounded-up payment used in
          the planner, not the exact mathematical EMI.</strong> The exact EMI for this balance,
          rate and {LOAN.tenure}-month term is {moneyText("43391.16")}. Using {moneyText(LOAN.instalment)}{" "}
          is why the baseline clears in exactly 240 months. LoanPilot projects the payoff from the
          instalment you enter, rather than assuming the lender's stated tenure is exact.
        </p>
      </Section>

      <Section title="Example 1 — Add ₹5,000 every month">
        <p className={paragraph}>
          Keep the {moneyText(LOAN.instalment)} instalment and pay {moneyText("48392")} a month
          instead. The extra {moneyText("5000")} goes to principal every month.
        </p>
        <ExampleTable
          caption="Current loan versus paying ₹5,000 extra each month"
          headers={["Measure", "Current plan", "Extra ₹5,000/month"]}
          rows={[
            { label: "Monthly payment", values: [`${moneyText(LOAN.instalment)}/mo`, `${moneyText("48392")}/mo`] },
            { label: "Interest paid", values: [moneyText(BASELINE.interest), moneyText("4024461.23")] },
            { label: "Total paid", values: [moneyText(BASELINE.totalPaid), moneyText("9024461.23")] },
            { label: "Paid off in", values: [duration(240), duration(187)], emphasis: true },
          ]}
        />
        <p className={`mt-3 ${paragraph}`}>
          <strong className={strong}>
            {moneyText("1389093.08")} less interest and the loan clears {duration(53)} early.
          </strong>{" "}
          Because the monthly payment is higher, the cash paid falls by the same amount as the
          interest saved. This is close to the figures other calculators publish for a similar case.
        </p>
        <GrossSavingsNote />
        <TryThisScenario />
      </Section>

      <Section title="Example 2 — Double the extra to ₹10,000 a month">
        <p className={paragraph}>
          Now pay {moneyText("53392")} a month. Doubling the extra payment does not exactly double
          the benefit, because the loan ends sooner and there are fewer months left in which the
          extra amount can work.
        </p>
        <ExampleTable
          caption="Current loan versus paying ₹10,000 extra each month"
          headers={["Measure", "Current plan", "Extra ₹10,000/month"]}
          rows={[
            { label: "Monthly payment", values: [`${moneyText(LOAN.instalment)}/mo`, `${moneyText("53392")}/mo`] },
            { label: "Interest paid", values: [moneyText(BASELINE.interest), moneyText("3235052.47")] },
            { label: "Total paid", values: [moneyText(BASELINE.totalPaid), moneyText("8235052.47")] },
            { label: "Paid off in", values: [duration(240), duration(155)], emphasis: true },
          ]}
        />
        <p className={`mt-3 ${paragraph}`}>
          <strong className={strong}>
            {moneyText("2178501.84")} less interest and {duration(85)} off the payoff.
          </strong>{" "}
          That is about 1.6 times the saving from Example 1, not twice as much.
        </p>
        <GrossSavingsNote />
        <TryThisScenario />
      </Section>

      <Section title="Example 3 — The same ₹5 lakh, at three different months">
        <p className={paragraph}>
          Here the instalment stays at {moneyText(LOAN.instalment)}/mo and a single{" "}
          {moneyText("500000")} payment is applied in month 24, 60 or 180 of the remaining term.
          The amount is identical; only the timing changes.
        </p>
        <ExampleTable
          caption="Interest saved by a ₹5 lakh lump sum at month 24, 60 or 180"
          headers={["Lump-sum month", "Interest saved", "Time saved", "Paid off in"]}
          rows={[
            { label: "Month 24 (year 2)", values: [moneyText("1457163.09"), duration(45), duration(195)], emphasis: true, emphasisIndex: 0 },
            { label: "Month 60 (year 5)", values: [moneyText("1069038.36"), duration(36), duration(204)] },
            { label: "Month 180 (year 15)", values: [moneyText("222126.24"), duration(16), duration(224)] },
          ]}
        />
        <p className={`mt-3 ${paragraph}`}>
          <strong className={strong}>
            The early payment saves about 6.6 times as much interest as the late one.
          </strong>{" "}
          A lump sum removes principal that would otherwise keep accruing interest. Late in the
          loan there is little interest left to remove. In LoanPilot's model the lump sum is applied
          in the month you choose, after that month's instalment; real lenders may apply it
          differently.
        </p>
        <GrossSavingsNote />
        <TryThisScenario />
      </Section>

      <Section title="Example 4 — Choose a 15-year payoff target">
        <p className={paragraph}>
          Instead of picking an extra amount, ask what monthly payment would clear the balance in
          180 months. LoanPilot solves for that payment.
        </p>
        <ExampleTable
          caption="Current loan versus a 180-month payoff target"
          headers={["Measure", "Current plan", "15-year target"]}
          rows={[
            { label: "Monthly payment", values: [`${moneyText(LOAN.instalment)}/mo`, `${moneyText("49236.98")}/mo`] },
            { label: "Interest paid", values: [moneyText(BASELINE.interest), moneyText("3862655.54")] },
            { label: "Total paid", values: [moneyText(BASELINE.totalPaid), moneyText("8862655.54")] },
            { label: "Paid off in", values: [duration(240), duration(180)], emphasis: true },
          ]}
        />
        <p className={`mt-3 ${paragraph}`}>
          <strong className={strong}>
            The required payment is {moneyText("5844.98")} more each month
          </strong>
          , and it saves {moneyText("1550898.77")} of interest over five years less. A target term
          is useful when the payoff date matters more than keeping the monthly cash flow unchanged.
        </p>
        <GrossSavingsNote />
        <TryThisScenario />
      </Section>

      <Section title="Example 5 — Combine a monthly extra and a lump sum">
        <p className={paragraph}>
          LoanPilot can model both levers together: {moneyText("5000")} extra every month plus a{" "}
          {moneyText("200000")} lump sum in month 24.
        </p>
        <ExampleTable
          caption="Current loan versus an extra ₹5,000 monthly payment plus a ₹2 lakh lump sum"
          headers={["Measure", "Current plan", "Combined plan"]}
          rows={[
            { label: "Monthly payment", values: [`${moneyText(LOAN.instalment)}/mo`, `${moneyText("48392")}/mo`] },
            { label: "Interest paid", values: [moneyText(BASELINE.interest), moneyText("3619965.06")] },
            { label: "Total paid", values: [moneyText(BASELINE.totalPaid), moneyText("8619965.06")] },
            { label: "Paid off in", values: [duration(240), duration(174)], emphasis: true },
          ]}
        />
        <p className={`mt-3 ${paragraph}`}>
          <strong className={strong}>
            {moneyText("1793589.25")} less interest and {duration(66)} earlier payoff.
          </strong>{" "}
          That is more than either lever on its own, but each rupee still has to come from somewhere
          — compare it with your other uses for that cash.
        </p>
        <GrossSavingsNote />
        <TryThisScenario />
      </Section>

      <Section title="What these figures do and do not include">
        <ul className="ml-4 mb-4 list-disc">
          <li className={listItem}>
            Every savings figure on this page is gross interest saved,{" "}
            <strong className={strong}>before prepayment charges</strong>. A fee on a lump sum would
            reduce the net benefit.
          </li>
          <li className={listItem}>
            The rate is held fixed for the whole projection. A floating-rate loan that changes
            rate will not follow this schedule.
          </li>
          <li className={listItem}>
            Every payment is assumed to be made on time, and the extra amount is paid every month
            without a break.
          </li>
          <li className={listItem}>
            Money is carried at full precision and rounded only for display, so small paise
            differences can appear.
          </li>
          <li className={listItem}>
            These are model estimates, not financial advice. Keep an emergency fund before
            committing regular extra payments; see the{" "}
            <Link to="/disclaimer" className={strong}>
              disclaimer
            </Link>
            .
          </li>
        </ul>
        <p className={paragraph}>
          The conventions behind every number on this page are set out on the{" "}
          <Link to="/assumptions" className={strong}>
            assumptions and methodology page
          </Link>
          .
        </p>
      </Section>

      <Section title="Run your own numbers">
        <p className={paragraph}>
          To reproduce Example 1, enter {moneyText(LOAN.balance)} as the outstanding balance,{" "}
          {LOAN.rate}% as the rate, {LOAN.tenure} months as the tenure and{" "}
          {moneyText(LOAN.instalment)} as the current instalment. Select{" "}
          <strong className={strong}>Add extra payments</strong> and set the extra amount to{" "}
          {moneyText("5000")}. The comparison updates as you adjust it.
        </p>
        <CalculatorCta />
      </Section>
    </StaticPage>
  );
}
