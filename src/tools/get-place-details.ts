import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import { resolvePlaceRef } from "../resolvers/place-ref.js";
import type { PlaceData, Section } from "../types.js";
import { isPlaceBlock } from "../types.js";
import { findPlace } from "./shared.js";

export const getPlaceDetailsInputSchema = {
  trip_key: z
    .string()
    .min(1)
    .describe(
      "Trip used as the geographic anchor for the lookup. If the place is already in this trip it is matched there first.",
    ),
  place: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Place name or natural-language reference (e.g. 'Sensō-ji', 'the hotel', 'Ichiran Ramen on day 2'). Either place or place_id is required.",
    ),
  place_id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Exact Google place_id (starts with 'ChIJ…'), e.g. from wanderlog_search_places in detailed mode. Takes precedence over place.",
    ),
};

export const getPlaceDetailsDescription = `
Looks up rich details for a single place: address, rating and review count, phone, website,
weekly opening hours, business status, categories, coordinates, and a Google Maps link.

Use this to answer questions like "is X open on Monday?", "what's the phone number for Y?",
or to sanity-check a place before adding it. Resolution order:
  1. place_id if given (exact).
  2. A place already in the trip matching the reference (same syntax as wanderlog_remove_place).
  3. A place search biased to the trip's destination.

For a place already planned on a day, the hours on that day are listed first. Hours are the
regular weekly ones; public holidays can differ, so check with the place when it matters.
`.trim();

type Args = {
  trip_key: string;
  place?: string;
  place_id?: string;
};

function describeWhere(section: Section): string {
  return section.date ? `day ${section.date}` : section.heading || "unscheduled";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The opening hours on a given date, e.g. "Monday: 9:00 AM – 6:00 PM". */
function hoursOn(place: PlaceData, date: string): string | undefined {
  const weekday = WEEKDAYS[new Date(date).getUTCDay()];
  return place.opening_hours?.weekday_text?.find((line) => line.startsWith(`${weekday}:`));
}

export function formatPlaceDetails(
  p: PlaceData,
  source: string,
  plannedDates: string[] = [],
): string {
  const lines: string[] = [p.name];
  if (p.business_status && p.business_status !== "OPERATIONAL") {
    lines.push(`Status: ${p.business_status.replace(/_/g, " ")}`);
  }
  for (const date of plannedDates) {
    const hours = hoursOn(p, date);
    if (hours) lines.push(`Planned ${date}, ${hours}`);
  }
  if (p.formatted_address) lines.push(`Address: ${p.formatted_address}`);
  if (p.rating !== undefined) {
    lines.push(`Rating: ★${p.rating} (${p.user_ratings_total ?? 0} reviews)`);
  }
  if (p.international_phone_number) lines.push(`Phone: ${p.international_phone_number}`);
  if (p.website) lines.push(`Website: ${p.website}`);
  const hours = p.opening_hours?.weekday_text;
  if (hours && hours.length > 0) {
    lines.push("Opening hours:");
    for (const h of hours) lines.push(`  ${h}`);
  }
  if (p.types && p.types.length > 0) {
    lines.push(`Categories: ${p.types.map((t) => t.replace(/_/g, " ")).join(", ")}`);
  }
  const amenities = p.amenities
    ? Object.entries(p.amenities)
        .filter(([, v]) => v)
        .map(([k]) => k.replace(/_/g, " "))
    : [];
  if (amenities.length > 0) lines.push(`Amenities: ${amenities.join(", ")}`);
  if (p.url) lines.push(`Google Maps: ${p.url}`);
  lines.push(`(${source})`);
  return lines.join("\n");
}

export async function getPlaceDetails(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    if (!args.place && !args.place_id) {
      throw new WanderlogValidationError("Provide either place or place_id.");
    }

    const entry = await ctx.tripCache.getEntry(args.trip_key);
    const trip = entry.snapshot;

    let detail: PlaceData;
    let source: string;
    let plannedDates: string[] = [];
    if (args.place_id) {
      detail = await ctx.rest.getPlaceDetails(args.place_id);
      source = "looked up by place_id";
    } else {
      const resolved = resolvePlaceRef(trip, args.place!);
      const matches =
        resolved.kind === "ambiguous"
          ? resolved.candidates
          : resolved.kind === "unique"
            ? [resolved.match]
            : [];
      const inTrip = matches.flatMap(({ block }) => (isPlaceBlock(block) ? [block.place] : []));
      // One place planned on several days is still one place to look up.
      if (resolved.kind === "ambiguous" && new Set(inTrip.map((p) => p.place_id)).size > 1) {
        const lines = matches.map((c, i) => {
          const name = isPlaceBlock(c.block) ? c.block.place.name : `${c.block.type} block`;
          return `  ${i + 1}. ${name} (${describeWhere(c.section)})`;
        });
        return {
          content: [
            {
              type: "text",
              text: `Multiple places in "${trip.title}" match "${args.place}":\n${lines.join("\n")}\n\nRetry with the full name, and add the day if that is not enough, as in "${matches.map(({ block }) => isPlaceBlock(block) && block.place.name).find(Boolean)} on day 2".`,
            },
          ],
        };
      }
      if (matches.length > 0 && inTrip.length === 0) {
        throw new WanderlogValidationError(
          `"${args.place}" in "${trip.title}" is a ${matches[0]!.block.type}, not a place.`,
          "Only places have details. wanderlog_get_trip shows what is saved for the others.",
        );
      }
      const saved = inTrip[0];
      if (saved) {
        plannedDates = matches.flatMap(({ section }) => section.date ?? []);
        source = `in "${trip.title}", ${matches.map((m) => describeWhere(m.section)).join(" and ")}`;
        try {
          detail = await ctx.rest.getPlaceDetails(saved.place_id);
        } catch {
          detail = saved;
          source += "; could not be refreshed, so this is what was saved when the place was added";
        }
      } else {
        const result = await findPlace(ctx, trip, entry.geos, args.place!);
        detail = result.detail;
        source = `search result near ${trip.title}; not in the trip${result.remark && `. ${result.remark}`}`;
      }
    }

    return { content: [{ type: "text", text: formatPlaceDetails(detail, source, plannedDates) }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
