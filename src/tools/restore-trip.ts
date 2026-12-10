import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const restoreTripInputSchema = {
  trip_key: z.string().min(1).describe("Key of a trip that was deleted (moved to trash)."),
};

export const restoreTripDescription = `
Brings a deleted trip back from Wanderlog's trash, with all its content. Use the trip_key that
wanderlog_delete_trip reported.
`.trim();

export async function restoreTrip(
  ctx: AppContext,
  args: { trip_key: string },
): Promise<ToolResult> {
  try {
    await ctx.rest.restoreTrip(args.trip_key);
    ctx.tripCache.invalidate(args.trip_key);
    const trip = await ctx.rest.getTrip(args.trip_key);
    return textResult(
      `Restored "${trip.title}" (${trip.startDate} → ${trip.endDate}).\n${ctx.config.baseUrl}/plan/${args.trip_key}`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
