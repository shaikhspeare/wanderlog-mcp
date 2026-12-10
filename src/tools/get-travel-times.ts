import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import { resolveDay } from "../resolvers/day.js";
import { resolvePlaceRef } from "../resolvers/place-ref.js";
import type { DistanceInfo, DistanceRoute, PlaceBlock, TripPlan } from "../types.js";
import { isPlaceBlock } from "../types.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const TRAVEL_MODES = ["driving", "walking", "transit"] as const;
type TravelMode = (typeof TRAVEL_MODES)[number];

const MAX_LEGS = 15;
const LOOKUP_SPACING_MS = 400;

export const getTravelTimesInputSchema = {
  trip_key: z.string().min(1).describe("The trip to measure."),
  day: z
    .string()
    .optional()
    .describe(
      "A day ('day 3', '2027-02-14', 'Monday'): measures each leg between that day's places in order.",
    ),
  from: z
    .string()
    .optional()
    .describe("A place already in the trip. Use with 'to' instead of 'day'."),
  to: z.string().optional().describe("A place already in the trip. Use with 'from'."),
  mode: z
    .enum(TRAVEL_MODES)
    .optional()
    .describe(
      "Mode to judge the schedule by. Defaults to each place's own travel mode, else driving.",
    ),
  include_hotel: z
    .boolean()
    .default(true)
    .describe(
      "With 'day': start from the hotel you woke up in and end at that night's hotel. Default true.",
    ),
};

export const getTravelTimesDescription = `
Estimates travel time and distance between places in a trip, using Wanderlog's routing
(driving, walking and public transit). Give a day to get every leg of that day in order, or
from + to for one pair. When places have start/end times, each leg is checked against the gap
between them and flagged when the travel does not fit — useful for fixed appointments such as
a meal at a set hour. Estimates can be missing or rough in some regions.
`.trim();

type Stop = { label: string; block: PlaceBlock };
type Leg = { from: Stop; to: Stop; info: DistanceInfo };

function routeKey(from: string, to: string, mode: string): string {
  return JSON.stringify([from, to, mode]);
}

function minutes(hhmm: string | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function hotelStops(trip: TripPlan, date: string): { start?: PlaceBlock; end?: PlaceBlock } {
  const hotels = trip.itinerary.sections
    .filter((s) => s.type === "hotels")
    .flatMap((s) => s.blocks)
    .filter((b): b is PlaceBlock => isPlaceBlock(b) && !!b.hotel?.checkIn && !!b.hotel?.checkOut);
  return {
    start: hotels.find((h) => h.hotel!.checkIn! < date && date <= h.hotel!.checkOut!),
    end: hotels.find((h) => h.hotel!.checkIn! <= date && date < h.hotel!.checkOut!),
  };
}

function resolveStop(trip: TripPlan, ref: string): Stop {
  const resolved = resolvePlaceRef(trip, ref);
  if (resolved.kind === "ambiguous") {
    throw new WanderlogValidationError(
      `"${ref}" matches ${resolved.candidates.length} places. Add the day, e.g. "${ref} on day 2", or an ordinal.`,
    );
  }
  if (resolved.kind === "none" || !isPlaceBlock(resolved.match.block)) {
    throw new WanderlogError(
      `No place matching "${ref}" in "${trip.title}"`,
      "place_ref_not_found",
    );
  }
  return { label: resolved.match.block.place.name, block: resolved.match.block };
}

export function dayStops(
  trip: TripPlan,
  dayRef: string,
  includeHotel: boolean,
): { date: string; stops: Stop[] } {
  const section = resolveDay(trip, dayRef);
  const date = section.date!;
  const places: Stop[] = section.blocks
    .filter((b): b is PlaceBlock => isPlaceBlock(b) && !!b.place.place_id)
    .map((b) => ({ label: b.place.name, block: b }));
  const stops = [...places];
  if (includeHotel) {
    const { start, end } = hotelStops(trip, date);
    if (start) stops.unshift({ label: `${start.place.name} (hotel)`, block: start });
    if (end) stops.push({ label: `${end.place.name} (hotel)`, block: end });
  }
  const deduped = stops.filter(
    (s, i) => i === 0 || s.block.place.place_id !== stops[i - 1]!.block.place.place_id,
  );
  return { date, stops: deduped };
}

function fmtRoute(route: DistanceRoute | null | undefined): string | null {
  const d = route?.route?.duration?.text;
  if (!d) return null;
  const km = route?.route?.distance?.text;
  return km ? `${d} (${km})` : d;
}

function isTravelMode(value: unknown): value is TravelMode {
  return (TRAVEL_MODES as readonly unknown[]).includes(value);
}

function legMode(to: Stop, mode?: TravelMode): TravelMode {
  const own = to.block.travelMode;
  return mode ?? (isTravelMode(own) ? own : "driving");
}

const MODE_ICON: Record<TravelMode, string> = { driving: "🚗", walking: "🚶", transit: "🚇" };

export function formatLeg(leg: Leg, index: number, mode?: TravelMode): string[] {
  const chosen = legMode(leg.to, mode);
  const parts = TRAVEL_MODES.map((m) => {
    const text = fmtRoute(leg.info[m]);
    return text ? `${MODE_ICON[m]} ${text}` : null;
  }).filter(Boolean);
  const lines = [
    `${index}. ${leg.from.label} → ${leg.to.label}: ${parts.length ? parts.join(" · ") : "no route found"}`,
  ];
  const seconds = leg.info[chosen]?.route?.duration?.value;
  const leave = minutes(leg.from.block.endTime ?? leg.from.block.startTime);
  const arriveBy = minutes(leg.to.block.startTime);
  if (seconds != null && leave !== null && arriveBy !== null) {
    const need = Math.ceil(seconds / 60);
    const gap = arriveBy - leave;
    const leaveAt = leg.from.block.endTime ?? leg.from.block.startTime;
    const arriveAt = leg.to.block.startTime;
    lines.push(
      gap < 0
        ? `   ⚠ schedule overlaps: ${leg.from.label} ends ${leaveAt} but ${leg.to.label} starts ${arriveAt}`
        : need > gap
          ? `   ⚠ ${chosen} needs ~${need} min but only ${gap} min between ${leaveAt} and ${arriveAt}`
          : `   ✓ ${chosen} ~${need} min fits the ${gap} min gap`,
    );
  }
  return lines;
}

export async function getTravelTimes(
  ctx: AppContext,
  args: {
    trip_key: string;
    day?: string;
    from?: string;
    to?: string;
    mode?: TravelMode;
    include_hotel?: boolean;
  },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    let title: string;
    let pairs: Array<[Stop, Stop]>;
    if (args.from || args.to) {
      if (!args.from || !args.to) {
        throw new WanderlogValidationError("Pass both 'from' and 'to', or a 'day'.");
      }
      const from = resolveStop(trip, args.from);
      const to = resolveStop(trip, args.to);
      title = `Travel from ${from.label} to ${to.label}`;
      pairs = [[from, to]];
    } else if (args.day) {
      const { date, stops } = dayStops(trip, args.day, args.include_hotel ?? true);
      if (stops.length < 2) {
        return textResult(
          `${date} has fewer than two places with a map location, so there is nothing to measure.`,
        );
      }
      title = `Travel times for ${date} in "${trip.title}"`;
      pairs = stops.slice(1).map((to, i) => [stops[i]!, to]);
    } else {
      throw new WanderlogValidationError("Pass a 'day', or both 'from' and 'to'.");
    }
    const truncated = pairs.length > MAX_LEGS;
    pairs = pairs.slice(0, MAX_LEGS);

    const cached = (await ctx.rest.getTripResources(args.trip_key)).distancesBetweenPlaces ?? {};
    const legs: Leg[] = [];
    let lookups = 0;
    for (const [from, to] of pairs) {
      const a = from.block.place.place_id;
      const b = to.block.place.place_id;
      const info: DistanceInfo = {};
      for (const m of TRAVEL_MODES) {
        const hit = cached[routeKey(a, b, m)];
        if (hit) info[m] = hit;
      }
      const wanted = legMode(to, args.mode);
      if (!info[wanted]) {
        if (lookups > 0) await new Promise((r) => setTimeout(r, LOOKUP_SPACING_MS));
        lookups++;
        Object.assign(info, await ctx.rest.getDistanceInfo(a, b));
      }
      legs.push({ from, to, info });
    }

    const lines = [title];
    legs.forEach((leg, i) => lines.push(...formatLeg(leg, i + 1, args.mode)));
    if (legs.length > 1) {
      const mode = args.mode ?? "driving";
      const known = legs.filter((leg) => leg.info[mode]?.route?.duration?.value != null);
      const total = known.reduce((sum, leg) => sum + leg.info[mode]!.route!.duration!.value, 0);
      const missing = legs.length - known.length;
      const note = missing ? ` (${missing} leg(s) have no ${mode} estimate)` : "";
      lines.push(
        "",
        `Total ${mode} time: ~${Math.round(total / 60)} min over ${known.length} legs${note}.`,
      );
    }
    if (truncated) lines.push(`(Only the first ${MAX_LEGS} legs were measured.)`);
    return textResult(lines.join("\n"));
  } catch (err) {
    return errorResult(err);
  }
}
