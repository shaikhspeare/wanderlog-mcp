import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { submitOp } from "./shared.js";

export const copyTripInputSchema = {
  trip_key: z.string().min(1).describe("The trip to copy."),
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('Title for the copy. Defaults to Wanderlog\'s "Copy of …".'),
};

export const copyTripDescription = `
Duplicates a trip inside Wanderlog (itinerary, notes, bookings and budget) and returns the new
trip's key. The copy is owned by you. Use it to keep
a safety copy before big changes, or to try a variant of the plan without touching the original.
`.trim();

export async function copyTrip(
  ctx: AppContext,
  args: { trip_key: string; title?: string },
): Promise<ToolResult> {
  try {
    const source = await ctx.tripCache.get(args.trip_key);
    const copy = await ctx.rest.copyTrip(args.trip_key);
    let title = copy.title;
    let renameNote = "";
    if (args.title && args.title !== copy.title) {
      try {
        await submitOp(ctx, copy.key, async (entry, submit) => {
          await submit([{ p: ["title"], od: entry.snapshot.title, oi: args.title }]);
        });
        title = args.title;
      } catch {
        renameNote = `\nThe copy was made but could not be renamed; rename it with wanderlog_update_trip.`;
      }
    }
    return textResult(
      `Copied "${source.title}" to "${title}" [key: ${copy.key}].\n${ctx.config.baseUrl}/plan/${copy.key}${renameNote}`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
