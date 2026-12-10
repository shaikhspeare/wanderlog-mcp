import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { submitOp } from "./shared.js";

export const TRIP_PRIVACY_VALUES = ["private", "friends", "public"] as const;
export type TripPrivacy = (typeof TRIP_PRIVACY_VALUES)[number];

export const updateTripInputSchema = {
  trip_key: z.string().min(1).describe("The trip to update."),
  title: z.string().trim().min(1).max(200).optional().describe("New trip title."),
  privacy: z
    .enum(TRIP_PRIVACY_VALUES)
    .optional()
    .describe(
      "Who can find the trip: 'private' (only you and collaborators), 'friends' (people who follow you), 'public' (anyone, may appear in search).",
    ),
};

export const updateTripDescription = `
Renames a Wanderlog trip and/or changes its privacy (private, friends, public).

Privacy controls who can discover the trip. Anyone holding a share link (see
wanderlog_get_share_link) can still open it, even when it is private. Dates are changed with
wanderlog_update_trip_dates, not here.
`.trim();

type Args = { trip_key: string; title?: string; privacy?: TripPrivacy };

export function buildUpdateTripOps(
  trip: { title: string; privacy: string },
  args: Pick<Args, "title" | "privacy">,
): Json0Op[] {
  const ops: Json0Op[] = [];
  if (args.title !== undefined && args.title !== trip.title) {
    ops.push({ p: ["title"], od: trip.title, oi: args.title });
  }
  if (args.privacy !== undefined && args.privacy !== trip.privacy) {
    ops.push({ p: ["privacy"], od: trip.privacy, oi: args.privacy });
  }
  return ops;
}

export async function updateTrip(ctx: AppContext, args: Args): Promise<ToolResult> {
  try {
    if (args.title === undefined && args.privacy === undefined) {
      throw new WanderlogValidationError("Nothing to change — pass a new title, privacy, or both.");
    }
    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const before = { title: entry.snapshot.title, privacy: entry.snapshot.privacy };
      const ops = buildUpdateTripOps(before, args);
      if (ops.length > 0) await submit(ops);
      return { before, changed: ops.length > 0 };
    });
    if (!result.changed) {
      return textResult(`"${result.before.title}" already has those settings. No changes made.`);
    }
    const changes: string[] = [];
    if (args.title !== undefined && args.title !== result.before.title) {
      changes.push(`title "${result.before.title}" → "${args.title}"`);
    }
    if (args.privacy !== undefined && args.privacy !== result.before.privacy) {
      changes.push(`privacy ${result.before.privacy} → ${args.privacy}`);
    }
    return textResult(`Updated trip: ${changes.join("; ")}.`);
  } catch (err) {
    return errorResult(err);
  }
}
