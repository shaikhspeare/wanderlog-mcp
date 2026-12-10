import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { describeTripContents, writeTripBackup } from "./trip-backup-shared.js";

export const backupTripInputSchema = {
  trip_key: z.string().min(1).describe("The trip to back up."),
};

export const backupTripDescription = `
Saves a full JSON snapshot of a trip (itinerary, notes, bookings, budget, journal) to a file on
the machine running this server. Call it before large or risky edits. The file path is returned;
wanderlog_delete_trip makes one automatically. This does not restore anything by itself — use
wanderlog_copy_trip for a second copy inside Wanderlog.
`.trim();

export async function backupTrip(ctx: AppContext, args: { trip_key: string }): Promise<ToolResult> {
  try {
    const backup = await writeTripBackup(ctx, args.trip_key);
    const kb = Math.max(1, Math.round(backup.bytes / 1024));
    return textResult(
      `Backed up "${backup.trip.title}" (${describeTripContents(backup.trip)}) to ${backup.path} (${kb} KB).`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
