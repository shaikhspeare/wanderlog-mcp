import { z } from "zod";
import type { AppContext } from "../context.js";
import type { Json0Op } from "../ot/apply.js";
import type { TripPlan } from "../types.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { submitOp } from "./shared.js";

export const setBudgetInputSchema = {
  trip_key: z.string().min(1).describe("The trip whose budget limit to set."),
  amount: z.number().min(0).describe("Total budget for the trip. 0 clears the limit."),
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/, "must be a 3-letter ISO 4217 code")
    .describe("ISO 4217 currency code, e.g. 'THB', 'VND', 'USD'."),
};

export const setBudgetDescription = `
Sets the trip's overall budget limit (amount and currency) shown in Wanderlog's budget tab.
Expenses keep their own currencies; wanderlog_get_budget_summary compares them to this limit.
`.trim();

export function buildSetBudgetOps(trip: TripPlan, amount: number, currencyCode: string): Json0Op[] {
  const next = { amount, currencyCode };
  const budget = trip.itinerary.budget;
  if (!budget) {
    return [
      {
        p: ["itinerary", "budget"],
        oi: { amount: next, expenses: [], payments: [], simplifyDebt: false },
      },
    ];
  }
  const current = budget.amount;
  return current === undefined
    ? [{ p: ["itinerary", "budget", "amount"], oi: next }]
    : [{ p: ["itinerary", "budget", "amount"], od: current, oi: next }];
}

export async function setBudget(
  ctx: AppContext,
  args: { trip_key: string; amount: number; currency: string },
): Promise<ToolResult> {
  try {
    const currency = args.currency.toUpperCase();
    const title = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      await submit(buildSetBudgetOps(entry.snapshot, args.amount, currency));
      return entry.snapshot.title;
    });
    return textResult(
      args.amount === 0
        ? `Cleared the budget limit of "${title}".`
        : `Set the budget of "${title}" to ${currency} ${args.amount.toLocaleString("en-US")}.`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
