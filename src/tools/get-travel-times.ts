import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import { resolveDay } from "../resolvers/day.js";
import type { PlaceBlock, Section, TripPlan } from "../types.js";
import { isPlaceBlock } from "../types.js";
import { findDaySectionByDate, resolveSectionRef } from "./shared.js";

const TRAVEL_MODES = ["driving", "transit", "walking"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const getTravelTimesInputSchema = {
  trip_key: z.string().min(1).describe("The trip to analyse."),
  day: z
    .string()
    .optional()
    .describe(
      "Which day (or list) to compute legs for: 'day 2', 'May 4', '2026-05-04', or a custom list heading. Omit to cover every day that has 2+ places.",
    ),
  travel_mode: z
    .enum(TRAVEL_MODES)
    .optional()
    .describe(
      "'driving', 'transit' (public transport), or 'walking'. Defaults to the trip's default travel mode (driving unless changed).",
    ),
};

export const getTravelTimesDescription = `
Computes travel distance and time between consecutive places in a day, in the order they are
currently arranged — the same numbers Wanderlog shows between itinerary items. They are estimates
without live traffic, so leave some slack.

Use it to sanity-check a day ("is day 2 too spread out?"), to answer "how long from X to Y?",
or to decide a better order before calling wanderlog_reorder_places. Legs are returned per
day with a total; places without a location are left out and named.
`.trim();

type Args = {
  trip_key: string;
  day?: string;
  travel_mode?: TravelMode;
};

/** Measured on 58 drives over 2 km on Jeju, December 2026: 1.26x at the median, 1.8x at most. */
const KOREA_DRIVING_WARNING =
  "Wanderlog's driving times run short in South Korea: on Jeju, Naver Map's are typically a quarter longer and sometimes close to double. Check any drive that matters in Naver Map, and do not present these times as reliable.";

export function legKey(from: string, to: string, mode: string): string {
  return JSON.stringify([from, to, mode]);
}

function sectionLabel(section: Section): string {
  if (section.date) return `${section.heading ? `${section.heading} — ` : ""}${section.date}`;
  return section.heading || "Places to visit";
}

function placesWithCoords(section: Section): PlaceBlock[] {
  return section.blocks.filter(
    (b): b is PlaceBlock => isPlaceBlock(b) && !!b.place.geometry?.location && !!b.place.place_id,
  );
}

function namesWithoutCoords(section: Section): string[] {
  const routed = placesWithCoords(section);
  return section.blocks.flatMap((b) =>
    isPlaceBlock(b) && !routed.includes(b) ? [b.place.name] : [],
  );
}

function resolveScope(trip: TripPlan, day?: string): Section[] {
  if (!day) {
    return trip.itinerary.sections.filter(
      (s) => s.mode === "dayPlan" && placesWithCoords(s).length >= 2,
    );
  }
  try {
    const resolved = resolveDay(trip, day);
    const found = findDaySectionByDate(trip, resolved.date!);
    if (found) return [found.section];
  } catch {
    // fall through to section headings
  }
  const bySection = resolveSectionRef(trip, day);
  if (bySection.kind === "unique") return [bySection.match.section];
  throw new WanderlogValidationError(
    bySection.kind === "ambiguous"
      ? `${bySection.candidates.length} lists are called "${day}" in "${trip.title}". Rename one, or ask for a day.`
      : `No day or list matching "${day}" in "${trip.title}".`,
  );
}

function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatDistance(metres: number): string {
  const km = metres / 1000;
  return `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

export async function getTravelTimes(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const entry = await ctx.tripCache.getEntry(args.trip_key);
    const trip = entry.snapshot;
    const defaultMode = trip.itinerary.options?.defaultTravelMode;
    const mode: TravelMode =
      args.travel_mode ??
      (TRAVEL_MODES.includes(defaultMode as TravelMode) ? (defaultMode as TravelMode) : "driving");

    const sections = resolveScope(trip, args.day);
    const runs = sections
      .map((section) => ({ section, places: placesWithCoords(section) }))
      .filter((r) => r.places.length >= 2);
    if (runs.length === 0) {
      const text = args.day
        ? `"${args.day}" in "${trip.title}" has fewer than two places with a location, so there is nothing to route.`
        : `No day in "${trip.title}" has two places with a location yet, so there is nothing to route.`;
      return { content: [{ type: "text", text }] };
    }

    const legs = await ctx.rest.getDistances({
      travelMode: mode,
      placeRuns: runs.map((r) => ({
        sectionId: r.section.id,
        places: r.places.map((p) => ({
          id: p.place.place_id,
          longitude: p.place.geometry!.location.lng,
          latitude: p.place.geometry!.location.lat,
        })),
      })),
    });

    const out: string[] = [`Travel times in "${trip.title}" (${mode}):`];
    for (const { section, places } of runs) {
      const rows: string[] = [];
      let seconds = 0;
      let metres = 0;
      let missing = 0;
      for (const [i, to] of places.slice(1).entries()) {
        const from = places[i]!;
        const leg = `  ${from.place.name} → ${to.place.name}`;
        const route = legs[legKey(from.place.place_id, to.place.place_id, mode)]?.route;
        if (!route?.distance || !route.duration) {
          missing++;
          rows.push(`${leg}: no route`);
          continue;
        }
        // Wanderlog's own texts mix miles and kilometres, so format the numbers.
        seconds += route.duration.value;
        metres += route.distance.value;
        rows.push(
          `${leg}: ${formatDuration(route.duration.value)} (${formatDistance(route.distance.value)})`,
        );
      }
      const gap = missing
        ? `, without the ${missing} leg${missing === 1 ? " that has" : "s that have"} no route`
        : "";
      out.push(
        "",
        `${sectionLabel(section)} — total ${formatDuration(seconds)}, ${formatDistance(metres)}${gap}`,
        ...rows,
      );
      const left = namesWithoutCoords(section);
      if (left.length > 0) {
        out.push(
          `  Left out, as ${left.length === 1 ? "it has" : "they have"} no location: ${left.join(", ")}`,
        );
      }
    }
    const isKorea = entry.geos?.some((geo) => [geo.name, geo.countryName].includes("South Korea"));
    if (mode === "driving" && isKorea) {
      out.push("", KOREA_DRIVING_WARNING);
    }
    out.push(
      "",
      "Reorder with wanderlog_reorder_places or move places with wanderlog_move_place to shorten long days.",
    );
    return { content: [{ type: "text", text: out.join("\n") }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
