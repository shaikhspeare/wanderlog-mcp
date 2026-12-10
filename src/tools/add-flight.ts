import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { fold } from "../resolvers/booking-ref.js";
import type {
  Airline,
  FlightAirport,
  FlightEndpoint,
  FlightStop,
  Section,
  TripPlan,
} from "../types.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import {
  buildNoteDelta,
  findTripCenter,
  generateBlockId,
  isValidDate,
  requireUserId,
  submitOp,
  validateChronology,
} from "./shared.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:mm");
const iata = z.string().regex(/^[A-Za-z]{3}$/, "must be a 3-letter IATA airport code");

export const addFlightInputSchema = {
  trip_key: z.string().min(1).describe("The trip to add the flight to."),
  flight_number: z
    .string()
    .min(1)
    .describe(
      "Flight number with or without the airline code: 'VN601', 'TG 561', or '601' with airline.",
    ),
  airline: z
    .string()
    .optional()
    .describe(
      "Airline IATA code ('VN') or name ('Vietnam Airlines'). Optional when flight_number starts with the code.",
    ),
  depart_date: date.describe("Local departure date."),
  depart_airport: iata
    .optional()
    .describe(
      "Departure airport IATA code. Picks the leg of a multi-stop flight; required if the schedule lookup fails.",
    ),
  arrive_airport: iata
    .optional()
    .describe("Arrival airport IATA code. Required if the schedule lookup fails."),
  depart_time: time
    .optional()
    .describe("Local departure time. Defaults to the published schedule."),
  arrive_time: time.optional().describe("Local arrival time. Defaults to the published schedule."),
  arrive_date: date
    .optional()
    .describe("Local arrival date. Defaults to the schedule, else depart_date."),
  confirmation_number: z.string().optional().describe("Booking reference."),
  traveler_names: z.array(z.string()).optional().describe("Passenger names."),
  notes: z.string().optional().describe("Notes shown on the flight (Markdown)."),
};

export const addFlightDescription = `
Adds a flight to a trip's Flights section, creating the section if needed. The airline and
flight number are looked up in Wanderlog's flight schedules to fill in airports and times, so
usually only flight_number and depart_date are needed. Pass depart_airport to pick one leg of a
multi-stop flight. If the schedule lookup finds nothing, pass both airports and both times.
Check the returned route and times with the user.
`.trim();

type Args = {
  trip_key: string;
  flight_number: string;
  airline?: string;
  depart_date: string;
  depart_airport?: string;
  arrive_airport?: string;
  depart_time?: string;
  arrive_time?: string;
  arrive_date?: string;
  confirmation_number?: string;
  traveler_names?: string[];
  notes?: string;
};

export function parseFlightNumber(raw: string): { code?: string; number: number } {
  const m = /^\s*([A-Za-z][A-Za-z0-9]|[0-9][A-Za-z])?\s*-?\s*(\d{1,4})\s*$/.exec(raw);
  if (!m)
    throw new WanderlogValidationError(
      `"${raw}" is not a flight number. Use e.g. "VN601" or "601".`,
    );
  return { code: m[1]?.toUpperCase(), number: Number.parseInt(m[2]!, 10) };
}

export function pickAirline(airlines: Airline[], ref: string): Airline {
  const wanted = fold(ref);
  const byCode = airlines.find((a) => a.iata.toLowerCase() === wanted);
  if (byCode) return byCode;
  const exact = airlines.filter(
    (a) => fold(a.name) === wanted || fold(a.localizedName ?? "") === wanted,
  );
  if (exact.length === 1) return exact[0]!;
  const partial = airlines.filter((a) => fold(a.name).includes(wanted));
  if (partial.length === 1) return partial[0]!;
  const options = (exact.length ? exact : partial).slice(0, 8).map((a) => `${a.name} (${a.iata})`);
  throw new WanderlogValidationError(
    options.length
      ? `Airline "${ref}" is ambiguous: ${options.join(", ")}. Pass the 2-letter code.`
      : `No airline named "${ref}". Pass the 2-letter IATA code.`,
  );
}

export function pickStop(stops: FlightStop[], from?: string, to?: string): FlightStop | null {
  const f = from?.toUpperCase();
  const t = to?.toUpperCase();
  return (
    stops.find(
      (s) => (!f || s.depart.airport?.iata === f) && (!t || s.arrive.airport?.iata === t),
    ) ?? null
  );
}

const FLIGHTS_FOLLOW = new Set(["hotels", "rentalCars", "transit", "cruise", "normal"]);

/** Wanderlog orders reservation sections: notes, attachments, flights, hotels, … */
export function flightsSectionIndex(sections: Section[]): number {
  const i = sections.findIndex((s) => FLIGHTS_FOLLOW.has(s.type));
  return i < 0 ? sections.length : i;
}

export function buildFlightsSection(block: Record<string, unknown>): Record<string, unknown> {
  return {
    id: generateBlockId(),
    heading: "Flights",
    text: { ops: [{ insert: "\n" }] },
    placeMarkerColor: "#3498db",
    placeMarkerIcon: "plane",
    type: "flights",
    mode: "placeList",
    blocks: [block],
  };
}

export function flightInsertOp(trip: TripPlan, block: Record<string, unknown>): Json0Op {
  const sections = trip.itinerary.sections;
  const existing = sections.findIndex((s) => s.type === "flights");
  if (existing >= 0) {
    return {
      p: ["itinerary", "sections", existing, "blocks", sections[existing]!.blocks.length],
      li: block,
    };
  }
  return {
    p: ["itinerary", "sections", flightsSectionIndex(sections)],
    li: buildFlightsSection(block),
  };
}

async function airportByIata(
  ctx: AppContext,
  center: { lat: number; lng: number } | null,
  code: string,
): Promise<FlightAirport> {
  const upper = code.toUpperCase();
  try {
    const predictions = await ctx.rest.searchPlacesAutocomplete({
      input: `${upper} airport`,
      sessionToken: crypto.randomUUID(),
      location: { latitude: center?.lat ?? 0, longitude: center?.lng ?? 0 },
      radius: 50_000,
    });
    const first = predictions[0];
    if (first) {
      const place = await ctx.rest.getPlaceDetails(first.place_id);
      return {
        iata: upper,
        name: place.name,
        cityName: place.name,
        googlePlace: place as unknown as Record<string, unknown>,
      };
    }
  } catch {
    // Fall through: an airport without map data still shows in the trip.
  }
  return { iata: upper, name: upper, cityName: upper };
}

export async function addFlight(ctx: AppContext, args: Args): Promise<ToolResult> {
  try {
    const userId = requireUserId(ctx);
    if (!isValidDate(args.depart_date))
      throw new WanderlogValidationError(`Invalid depart_date "${args.depart_date}".`);
    const parsed = parseFlightNumber(args.flight_number);
    const airlines = await ctx.rest.listAirlines();
    const airlineRef = args.airline ?? parsed.code;
    if (!airlineRef) {
      throw new WanderlogValidationError(
        "Pass the airline, or a flight number that starts with its code (e.g. VN601).",
      );
    }
    const airline = airlines.length
      ? pickAirline(airlines, airlineRef)
      : { iata: airlineRef.toUpperCase(), name: airlineRef.toUpperCase() };
    if (parsed.code && parsed.code !== airline.iata) {
      throw new WanderlogValidationError(
        `Flight number ${args.flight_number} does not match airline ${airline.name} (${airline.iata}).`,
      );
    }

    const stops = await ctx.rest.getFlightStops({
      airlineIata: airline.iata,
      flightNumber: parsed.number,
      departDate: args.depart_date,
    });
    const stop = pickStop(stops, args.depart_airport, args.arrive_airport);
    const entry = await ctx.tripCache.getEntry(args.trip_key);
    const center = findTripCenter(entry.snapshot, entry.geos);

    let depart: FlightEndpoint;
    let arrive: FlightEndpoint;
    let source: string;
    if (stop) {
      depart = {
        ...stop.depart,
        type: "depart",
        date: args.depart_date,
        time: args.depart_time ?? stop.depart.time,
      };
      arrive = {
        ...stop.arrive,
        type: "arrive",
        date: args.arrive_date ?? stop.arrive.date ?? args.depart_date,
        time: args.arrive_time ?? stop.arrive.time,
      };
      source = "published schedule";
    } else {
      if (stops.length > 0 && (args.depart_airport || args.arrive_airport)) {
        const legs = stops
          .map((s) => `${s.depart.airport?.iata}→${s.arrive.airport?.iata}`)
          .join(", ");
        throw new WanderlogValidationError(
          `${airline.iata}${parsed.number} on ${args.depart_date} flies ${legs}; none matches the airports you gave.`,
        );
      }
      if (!args.depart_airport || !args.arrive_airport || !args.depart_time || !args.arrive_time) {
        throw new WanderlogError(
          `No schedule found for ${airline.iata}${parsed.number} on ${args.depart_date}.`,
          "flight_not_found",
          "Check the number and date, or pass depart_airport, arrive_airport, depart_time and arrive_time to add it manually.",
        );
      }
      depart = {
        type: "depart",
        date: args.depart_date,
        time: args.depart_time,
        airport: await airportByIata(ctx, center, args.depart_airport),
      };
      arrive = {
        type: "arrive",
        date: args.arrive_date ?? args.depart_date,
        time: args.arrive_time,
        airport: await airportByIata(ctx, center, args.arrive_airport),
      };
      source = "details you gave";
    }
    if (depart.time && arrive.time && arrive.date) {
      validateChronology("depart", depart.date!, depart.time, "arrive", arrive.date, arrive.time);
    }

    const block = {
      id: generateBlockId(),
      type: "flight",
      flightInfo: { airline: { iata: airline.iata, name: airline.name }, number: parsed.number },
      depart,
      arrive,
      addedBy: { type: "user", userId },
      text: buildNoteDelta(args.notes),
      travelerNames: args.traveler_names ?? [],
      confirmationNumber: args.confirmation_number ?? "",
      attachments: [],
    };
    const title = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      await submit([flightInsertOp(entry.snapshot, block)]);
      return entry.snapshot.title;
    });
    const where = (e: FlightEndpoint) =>
      `${e.airport?.name ?? e.airport?.iata ?? "?"} (${e.airport?.iata ?? "?"}) ${[e.date, e.time].filter(Boolean).join(" ")}`;
    const others =
      stop && stops.length > 1
        ? `\nThis flight has ${stops.length} legs; added ${depart.airport?.iata}→${arrive.airport?.iata}. Pass depart_airport for another leg.`
        : "";
    return textResult(
      `Added flight ${airline.iata}${parsed.number} (${airline.name}) to "${title}" from the ${source}:\n  Departs ${where(depart)}\n  Arrives ${where(arrive)}${others}`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
