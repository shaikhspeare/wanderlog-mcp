import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { isPlaceBlock, type PlaceData } from "../types.js";
import {
  buildNoteDelta,
  buildPlaceBlock,
  findBlockTargetSection,
  findPlace,
  requireUserId,
  submitOp,
  validateTimeInputs,
} from "./shared.js";

const timeOfDay = z.string().regex(/^\d{2}:\d{2}$/, "must be HH:mm");

export const addPlacesInputSchema = {
  trip_key: z.string().min(1).describe("The trip to add to."),
  places: z
    .array(
      z.object({
        place: z
          .string()
          .min(1)
          .optional()
          .describe("Place name, with the city or neighborhood if it is a common one."),
        place_id: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Exact Google place_id from wanderlog_search_places (response_format: 'detailed'). Use it instead of place when the name alone could match the wrong branch.",
          ),
        note: z.string().optional().describe("Note shown on the place itself (markdown)."),
        start_time: timeOfDay.optional().describe("Start time, HH:mm."),
        end_time: timeOfDay.optional().describe("End time, HH:mm. Only used with start_time."),
      }),
    )
    .min(1)
    .max(15)
    .describe("The places in the order they should appear, 1 to 15. Each needs place or place_id."),
  day: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Day to add them to: 'day 2', 'May 4', or '2026-05-04'. Omit day and section for 'Places to visit'.",
    ),
  section: z
    .string()
    .min(1)
    .optional()
    .describe("Undated list to add them to, by its heading. Takes precedence over day."),
};

export const addPlacesDescription = `
Adds up to 15 places to one day or list in a single call, in the order given, each with its own
note and times. Use it to lay out a whole day; use wanderlog_add_place for a single place.

Every place is looked up first and then all of them are saved together, so the trip never ends up
with half a day. A place that cannot be found, or that is already there at the same time, is left
out and listed in the reply; the others are still added. That makes it safe to send the same call
again after an error.

Names are looked up near the trip's destination. The reply gives the address of each match and says
when none or several have the name you gave: check them, and fix a wrong branch with wanderlog_remove_place and place_id.
`.trim();

type Args = z.infer<z.ZodObject<typeof addPlacesInputSchema>>;

const NOT_FOUND_CODES = new Set(["place_not_found", "not_found"]);

export async function addPlaces(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    for (const { place, place_id, start_time, end_time } of args.places) {
      if (!place && !place_id) {
        throw new WanderlogValidationError("Every entry in places needs place or place_id.");
      }
      validateTimeInputs(start_time, end_time);
    }
    const userId = requireUserId(ctx);
    const { snapshot, geos } = await ctx.tripCache.getEntry(args.trip_key);
    findBlockTargetSection(snapshot, args, "place");

    const found: Array<{
      item: Args["places"][number];
      detail: PlaceData;
      remark: string;
      imageKeys: string[];
    }> = [];
    const notAdded: string[] = [];
    // One at a time: Wanderlog rate-limits bursts of lookups.
    for (const item of args.places) {
      const label = item.place ?? "the given place_id";
      try {
        const { detail, remark } = item.place_id
          ? { detail: await ctx.rest.getPlaceDetails(item.place_id), remark: "" }
          : await findPlace(ctx, snapshot, geos, item.place!);
        found.push({ item, detail, remark, imageKeys: await ctx.rest.getPlacePhotos(detail) });
      } catch (err) {
        if (!(err instanceof WanderlogError)) throw err;
        if (!NOT_FOUND_CODES.has(err.code)) {
          throw new WanderlogError(
            `Nothing was added: the lookup of ${label} failed. ${err.message}`,
            err.code,
            { hint: err.hint, followUps: err.followUps },
          );
        }
        notAdded.push(`${label}: not found`);
      }
    }
    if (found.length === 0) {
      throw new WanderlogError(
        `None of the places could be found, so nothing was added:\n  ${notAdded.join("\n  ")}`,
        "place_not_found",
        "Try more specific names, or find the right place_id with wanderlog_search_places.",
      );
    }

    const { label, tripTitle, added, present } = await submitOp(
      ctx,
      args.trip_key,
      async (entry, submit) => {
        const target = findBlockTargetSection(entry.snapshot, args, "place");
        const { blocks } = target.section;
        const slot = (placeId: string, startTime?: string | null) =>
          `${placeId} ${startTime ?? ""}`;
        const taken = new Set(
          blocks.filter(isPlaceBlock).map((block) => slot(block.place.place_id, block.startTime)),
        );
        const ops: Json0Op[] = [];
        const added: string[] = [];
        const present: string[] = [];
        for (const { item, detail, remark, imageKeys } of found) {
          const { note, start_time, end_time } = item;
          if (taken.has(slot(detail.place_id, start_time))) {
            present.push(`${detail.name}: already there${start_time ? ` at ${start_time}` : ""}`);
            continue;
          }
          taken.add(slot(detail.place_id, start_time));
          const path = [
            "itinerary",
            "sections",
            target.index,
            "blocks",
            blocks.length + added.length,
          ];
          const block = { ...buildPlaceBlock(detail, userId), text: buildNoteDelta(note) };
          ops.push({ p: path, li: block });
          if (imageKeys.length > 0) ops.push({ p: [...path, "imageKeys"], oi: imageKeys });
          if (start_time) ops.push({ p: [...path, "startTime"], oi: start_time });
          if (end_time) ops.push({ p: [...path, "endTime"], oi: end_time });
          const times = start_time ? `${start_time}${end_time ? `–${end_time}` : ""} ` : "";
          const address = detail.formatted_address ? ` — ${detail.formatted_address}` : "";
          added.push(`${times}${detail.name}${address}${remark && ` (${remark})`}`);
        }
        if (ops.length > 0) await submit(ops);
        return { label: target.label, tripTitle: entry.snapshot.title, added, present };
      },
    );

    const lines = [
      added.length > 0
        ? `Added ${added.length} place${added.length === 1 ? "" : "s"} to ${label} in "${tripTitle}", in this order:`
        : `Nothing new to add to ${label} in "${tripTitle}".`,
      ...added.map((line) => `  ${line}`),
    ];
    notAdded.push(...present);
    if (notAdded.length > 0) lines.push("Not added:", ...notAdded.map((line) => `  ${line}`));
    return { content: [{ type: "text", text: lines.join("\n") }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
