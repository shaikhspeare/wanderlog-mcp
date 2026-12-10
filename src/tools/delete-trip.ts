import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { requireUserId } from "./shared.js";
import { describeTripContents, writeTripBackup } from "./trip-backup-shared.js";

export const deleteTripInputSchema = {
  trip_key: z.string().min(1).describe("The trip to delete."),
  confirm_title: z
    .string()
    .min(1)
    .describe(
      "The trip's exact title, typed back as confirmation. Ask the user to confirm before filling this in; never guess it.",
    ),
};

export const deleteTripDescription = `
Moves one of your own trips to Wanderlog's trash. DESTRUCTIVE: always confirm with the user first.

Safety: confirm_title must equal the trip's title, and a JSON backup is written before the
delete (its path is returned). A deleted trip can be brought back with wanderlog_restore_trip
using the same trip_key. Trips you collaborate on but do not own cannot be deleted here.
`.trim();

function normalizeTitle(title: string): string {
  return title.normalize("NFC").replace(/\s+/g, " ").trim();
}

export async function deleteTrip(
  ctx: AppContext,
  args: { trip_key: string; confirm_title: string },
): Promise<ToolResult> {
  try {
    const userId = requireUserId(ctx);
    const trip = await ctx.rest.getTrip(args.trip_key);
    if (normalizeTitle(args.confirm_title) !== normalizeTitle(trip.title)) {
      throw new WanderlogValidationError(
        `confirm_title "${args.confirm_title}" does not match the trip title "${trip.title}". Nothing was deleted.`,
        "Ask the user to confirm the exact trip they want deleted.",
      );
    }
    if (trip.userId !== userId) {
      throw new WanderlogError(
        `"${trip.title}" belongs to another Wanderlog user, so it cannot be deleted from this account.`,
        "not_owner",
      );
    }
    const backup = await writeTripBackup(ctx, args.trip_key);
    await ctx.rest.deleteTrip(args.trip_key);
    ctx.tripCache.invalidate(args.trip_key);
    return textResult(
      [
        `Deleted "${trip.title}" (${describeTripContents(backup.trip)}) — it is now in Wanderlog's trash.`,
        `Backup saved to ${backup.path}.`,
        `To undo, call wanderlog_restore_trip with trip_key "${args.trip_key}".`,
      ].join("\n"),
    );
  } catch (err) {
    return errorResult(err);
  }
}
