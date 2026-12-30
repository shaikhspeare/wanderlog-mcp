import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";

export const deleteTripInputSchema = z.object({
  trip_key: z.string().min(1).describe("The unique trip key from wanderlog_list_trips."),
  confirm_title: z
    .string()
    .min(1)
    .describe(
      "The trip's exact current title, as a confirmation guard. Look it up with wanderlog_list_trips or wanderlog_get_trip first; the call fails without deleting anything if it doesn't match exactly.",
    ),
});

export const deleteTripDescription = `
Permanently deletes a Wanderlog trip. This cannot be undone: the trip and all of its days,
places, notes, hotels, expenses, checklists, and journal entries are removed.

Confirmation guard: pass the trip's exact current title in 'confirm_title'. Look it up with
wanderlog_list_trips or wanderlog_get_trip first. If the title doesn't match exactly, the call
fails and nothing is deleted.

Only use this when the user explicitly asks to delete a whole trip. Never call it
speculatively or as part of a cleanup sweep.
`.trim();

type Args = z.infer<typeof deleteTripInputSchema>;

const withoutStraySpaces = (title: string) => title.trim().replace(/\s+/g, " ");

export async function deleteTrip(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    if (withoutStraySpaces(trip.title) !== withoutStraySpaces(args.confirm_title)) {
      throw new WanderlogValidationError("confirm_title does not match the trip's current title.", {
        hint: "Nothing was deleted. Look the title up with wanderlog_list_trips and check with the user that this is the trip they want deleted before trying again.",
      });
    }

    await ctx.rest.deleteTrip(args.trip_key);
    ctx.tripCache.invalidate(args.trip_key);
    ctx.pool.evict(args.trip_key);

    return {
      content: [
        {
          type: "text",
          text: `Deleted trip "${trip.title}" (key ${args.trip_key}). This cannot be undone.`,
        },
      ],
    };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
