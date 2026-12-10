import { z } from "zod";
import type { AppContext } from "../context.js";
import type { Expense, TripPlan } from "../types.js";
import { memberNameById } from "./collaborators-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const budgetSummaryInputSchema = {
  trip_key: z.string().min(1).describe("The trip to summarise."),
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/, "must be a 3-letter ISO 4217 code")
    .optional()
    .describe("Report currency. Defaults to the trip's budget currency."),
};

export const budgetSummaryDescription = `
Summarises a trip's spending: total against the budget limit, totals by category and by day,
what each collaborator paid, and who owes whom for split expenses. Amounts in other currencies
are converted with Wanderlog's exchange rates; the per-currency totals are listed too.
`.trim();

/** Units of each currency per 1 USD, as Wanderlog returns them. */
export type RatesPerUSD = Record<string, number>;

export function convert(
  amount: number,
  from: string,
  to: string,
  rates: RatesPerUSD,
): number | null {
  if (from === to) return amount;
  const fromRate = rates[from];
  const toRate = rates[to];
  if (!fromRate || !toRate) return null;
  return (amount / fromRate) * toRate;
}

export type BudgetSummary = {
  currency: string;
  limit: number | null;
  total: number;
  byCurrency: Map<string, number>;
  byCategory: Map<string, number>;
  byDay: Map<string, number>;
  paidBy: Map<number, number>;
  balances: Map<number, number>;
  unconverted: Expense[];
};

export function summarizeBudget(
  trip: TripPlan,
  currency: string,
  rates: RatesPerUSD,
): BudgetSummary {
  const budget = trip.itinerary.budget;
  const expenses = budget?.expenses ?? [];
  const limitAmount = budget?.amount as { amount?: number; currencyCode?: string } | undefined;
  const limit =
    limitAmount?.amount && limitAmount.currencyCode
      ? convert(limitAmount.amount, limitAmount.currencyCode, currency, rates)
      : null;
  const s: BudgetSummary = {
    currency,
    limit,
    total: 0,
    byCurrency: new Map(),
    byCategory: new Map(),
    byDay: new Map(),
    paidBy: new Map(),
    balances: new Map(),
    unconverted: [],
  };
  const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  for (const expense of expenses) {
    const raw = expense.amount?.amount ?? 0;
    const code = (expense.amount?.currencyCode ?? currency).toUpperCase();
    add(s.byCurrency, code, raw);
    const value = convert(raw, code, currency, rates);
    if (value === null) {
      s.unconverted.push(expense);
      continue;
    }
    s.total += value;
    add(s.byCategory, expense.category ?? "other", value);
    add(s.byDay, expense.associatedDate ?? expense.date ?? "undated", value);
    const payer = typeof expense.paidByUserId === "number" ? expense.paidByUserId : undefined;
    if (payer !== undefined) add(s.paidBy, payer, value);
    const users =
      (expense.splitWith as { users?: Array<{ id?: number }> } | undefined)?.users ?? [];
    const sharers = users.map((u) => u.id).filter((id): id is number => typeof id === "number");
    if (payer !== undefined && sharers.length > 0) {
      add(s.balances, payer, value);
      for (const id of sharers) add(s.balances, id, -value / sharers.length);
    }
  }
  return s;
}

/** Greedy settle-up: largest debtor pays largest creditor until balances clear. */
export function settleUp(
  balances: Map<number, number>,
): Array<{ from: number; to: number; amount: number }> {
  const eps = 0.005;
  const debtors = [...balances].filter(([, v]) => v < -eps).map(([id, v]) => ({ id, v: -v }));
  const creditors = [...balances].filter(([, v]) => v > eps).map(([id, v]) => ({ id, v }));
  debtors.sort((a, b) => b.v - a.v);
  creditors.sort((a, b) => b.v - a.v);
  const transfers: Array<{ from: number; to: number; amount: number }> = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i]!.v, creditors[j]!.v);
    transfers.push({ from: debtors[i]!.id, to: creditors[j]!.id, amount: pay });
    debtors[i]!.v -= pay;
    creditors[j]!.v -= pay;
    if (debtors[i]!.v <= eps) i++;
    if (creditors[j]!.v <= eps) j++;
  }
  return transfers;
}

function money(value: number, currency: string): string {
  const digits = Math.abs(value) >= 1000 || ["VND", "JPY", "KRW", "IDR"].includes(currency) ? 0 : 2;
  return `${currency} ${value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;
}

export function formatBudgetSummary(trip: TripPlan, s: BudgetSummary): string {
  const c = s.currency;
  const lines = [`Budget of "${trip.title}" (in ${c})`];
  const count = trip.itinerary.budget?.expenses?.length ?? 0;
  lines.push(`Spent: ${money(s.total, c)} across ${count} expense(s).`);
  if (s.limit !== null) {
    const left = s.limit - s.total;
    const pct = s.limit > 0 ? Math.round((s.total / s.limit) * 100) : 0;
    lines.push(
      `Limit: ${money(s.limit, c)} — ${left >= 0 ? `${money(left, c)} left` : `over by ${money(-left, c)}`} (${pct}% used).`,
    );
  } else {
    lines.push("No budget limit set (wanderlog_set_budget).");
  }
  if (s.byCurrency.size > 1 || !s.byCurrency.has(c)) {
    lines.push(
      `Entered as: ${[...s.byCurrency].map(([code, v]) => money(v, code)).join(" + ")} (converted with Wanderlog's rates).`,
    );
  }
  const section = (title: string, rows: Array<[string, number]>) => {
    if (rows.length === 0) return;
    lines.push("", `${title}:`);
    for (const [label, v] of rows) lines.push(`  • ${label}: ${money(v, c)}`);
  };
  section(
    "By category",
    [...s.byCategory].sort((a, b) => b[1] - a[1]),
  );
  section(
    "By day",
    [...s.byDay].sort((a, b) => a[0].localeCompare(b[0])),
  );
  section(
    "Paid by",
    [...s.paidBy].sort((a, b) => b[1] - a[1]).map(([id, v]) => [memberNameById(trip, id), v]),
  );
  const transfers = settleUp(s.balances);
  if (transfers.length > 0) {
    lines.push("", "To settle split expenses:");
    for (const t of transfers) {
      lines.push(
        `  • ${memberNameById(trip, t.from)} owes ${memberNameById(trip, t.to)} ${money(t.amount, c)}`,
      );
    }
  } else if (s.balances.size > 0) {
    lines.push("", "Split expenses are already even.");
  }
  const payments = (trip.itinerary.budget as { payments?: unknown[] } | undefined)?.payments ?? [];
  if (payments.length > 0) {
    lines.push(
      `(${payments.length} settle-up payment(s) recorded in Wanderlog are not deducted above.)`,
    );
  }
  if (s.unconverted.length > 0) {
    lines.push(
      "",
      `Not counted (no exchange rate): ${s.unconverted.map((e) => `${e.amount?.currencyCode} ${e.amount?.amount} ${e.description ?? ""}`.trim()).join("; ")}`,
    );
  }
  return lines.join("\n");
}

export async function budgetSummary(
  ctx: AppContext,
  args: { trip_key: string; currency?: string },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    const budgetCurrency = (trip.itinerary.budget?.amount as { currencyCode?: string } | undefined)
      ?.currencyCode;
    const firstExpenseCurrency = trip.itinerary.budget?.expenses?.[0]?.amount?.currencyCode;
    const currency = (
      args.currency ??
      budgetCurrency ??
      firstExpenseCurrency ??
      "USD"
    ).toUpperCase();
    const rates = (await ctx.rest.getTripResources(args.trip_key)).currencyRatesUSD ?? {};
    return textResult(formatBudgetSummary(trip, summarizeBudget(trip, currency, rates)));
  } catch (err) {
    return errorResult(err);
  }
}
