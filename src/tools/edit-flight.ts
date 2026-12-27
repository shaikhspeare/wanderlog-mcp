import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { describeFlight, resolveFlightRef } from "../resolvers/flight-ref.js";
import type { AirportEndpoint, FlightBlock, TripPlan } from "../types.js";
import { isFlightBlock } from "../types.js";
import {
  airportCodeSchema,
  flightDateSchema,
  flightTimeSchema,
  resolveAirport,
  resolveFlightDesignator,
  validateFlightChronology,
} from "./flight-shared.js";
import {
  assertBlockAtPath,
  buildNoteDelta,
  buildNoteReplaceDelta,
  findBlockById,
  isValidDate,
  submitOp,
} from "./shared.js";

export const editFlightInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the flight."),
  flight: z
    .string()
    .min(1)
    .describe(
      "Which flight to edit: flight code ('UA3553', 'UA 3553'), route ('EWR-YYZ'), or ordinal in departure order ('1st flight', 'last flight'). Add 'on YYYY-MM-DD' to pick by departure date.",
    ),
  flight_number: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(
      "New airline + flight number, like the flight-number field in Wanderlog: 'UA3555', 'UA 3555' or 'United 3555'. A bare number ('3555') keeps the current airline.",
    ),
  depart_airport: airportCodeSchema.optional().describe("New departure airport IATA code."),
  depart_date: flightDateSchema.optional().describe("New departure date (local)."),
  depart_time: flightTimeSchema.optional().describe("New departure time, 24h local."),
  arrive_airport: airportCodeSchema.optional().describe("New arrival airport IATA code."),
  arrive_date: flightDateSchema.optional().describe("New arrival date (local)."),
  arrive_time: flightTimeSchema.optional().describe("New arrival time, 24h local."),
  confirmation_number: z
    .string()
    .optional()
    .describe("New booking/confirmation number. Pass an empty string to clear it."),
  notes: z
    .string()
    .optional()
    .describe("Replace the flight's notes with this text. Pass an empty string to clear them."),
};

export const editFlightDescription = `
Updates an existing flight in a Wanderlog trip: airline and flight number, departure/arrival
airport, date, time, confirmation number, or notes. Only the fields you pass change; everything
else on the flight (traveler names, attachments, imported metadata) is preserved. Changing the
airline code fills in the airline name only when another flight in the trip already uses it.

At least one field to change must be provided. If the flight reference matches more than one
flight, returns the candidates without making changes.
`.trim();

type Args = {
  trip_key: string;
  flight: string;
  flight_number?: string;
  depart_airport?: string;
  depart_date?: string;
  depart_time?: string;
  arrive_airport?: string;
  arrive_date?: string;
  arrive_time?: string;
  confirmation_number?: string;
  notes?: string;
};

type EndpointKey = "depart" | "arrive";

const EDITABLE_FIELDS = [
  "flight_number",
  "depart_airport",
  "depart_date",
  "depart_time",
  "arrive_airport",
  "arrive_date",
  "arrive_time",
  "confirmation_number",
  "notes",
] as const;

export async function editFlight(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    if (EDITABLE_FIELDS.every((field) => args[field] === undefined)) {
      throw new WanderlogValidationError(
        `At least one of ${EDITABLE_FIELDS.join(", ")} must be provided`,
      );
    }
    for (const field of ["depart_date", "arrive_date"] as const) {
      const value = args[field];
      if (value !== undefined && !isValidDate(value)) {
        throw new WanderlogValidationError(`Invalid ${field}: "${value}". Use YYYY-MM-DD.`);
      }
    }

    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const trip = entry.snapshot;
      const match = resolveUniqueFlight(trip, args.flight, args.trip_key);
      const blockId = match.block.id;
      const block = assertBlockAtPath(trip, match.sectionIndex, match.blockIndex, blockId);
      if (!isFlightBlock(block)) {
        throw new WanderlogError(`Block ${blockId} is no longer a flight`, "stale_target");
      }

      const nextDepart = mergeEndpoint(
        trip,
        block.depart,
        args.depart_airport,
        args.depart_date,
        args.depart_time,
      );
      const nextArrive = mergeEndpoint(
        trip,
        block.arrive,
        args.arrive_airport,
        args.arrive_date,
        args.arrive_time,
      );
      if (nextDepart.date && nextDepart.time && nextArrive.date && nextArrive.time) {
        validateFlightChronology(
          nextDepart.date,
          nextDepart.time,
          nextArrive.date,
          nextArrive.time,
        );
      }

      const blockPath = ["itinerary", "sections", match.sectionIndex, "blocks", match.blockIndex];
      const ops: Json0Op[] = [
        ...flightInfoOps(trip, blockPath, block, args.flight_number),
        ...endpointOps(blockPath, block, "depart", nextDepart),
        ...endpointOps(blockPath, block, "arrive", nextArrive),
        ...confirmationOps(blockPath, block, args.confirmation_number),
        ...notesOps(blockPath, block, args.notes),
      ];
      if (ops.length === 0) {
        return { tripTitle: trip.title, label: describeFlight(block), changed: false };
      }
      await submit(ops);

      const updated = findBlockById(entry.snapshot, blockId)?.block;
      if (!updated || !isFlightBlock(updated)) {
        throw new WanderlogError("Updated flight could not be verified", "stale_target");
      }
      const label = describeFlight(updated);
      const arrive = [updated.arrive?.date, updated.arrive?.time].filter(Boolean).join(" ");
      const conf = updated.confirmationNumber ? ` · conf. ${updated.confirmationNumber}` : "";
      return {
        tripTitle: entry.snapshot.title,
        label: `${label}${arrive ? ` → ${arrive}` : ""}${conf}`,
        changed: true,
      };
    });

    const text = result.changed
      ? `Updated flight in "${result.tripTitle}" · ${result.label}.`
      : `Flight ${result.label} in "${result.tripTitle}" already has those values; nothing changed.`;
    return { content: [{ type: "text", text }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}

function resolveUniqueFlight(trip: TripPlan, ref: string, tripKey: string) {
  const resolved = resolveFlightRef(trip, ref);
  if (resolved.kind === "none") {
    throw new WanderlogError(
      `No flight matching "${ref}" found in "${trip.title}"`,
      "flight_ref_not_found",
      {
        hint: "Refer to the flight by code ('UA3553'), route ('EWR-YYZ'), or ordinal ('1st flight').",
        followUps: [
          `Call wanderlog_get_trip with trip_key "${tripKey}" to see the trip's flights.`,
        ],
      },
    );
  }
  if (resolved.kind === "ambiguous") {
    const candidates = resolved.candidates
      .map((candidate, index) => `  ${index + 1}. ${describeFlight(candidate.block)}`)
      .join("\n");
    throw new WanderlogValidationError(
      `The flight reference "${ref}" is ambiguous:\n${candidates}`,
      `Retry with a flight code, an ordinal prefix such as "1st ${ref}", or "${ref} on YYYY-MM-DD".`,
    );
  }
  return resolved.match;
}

function mergeEndpoint(
  trip: TripPlan,
  existing: AirportEndpoint | undefined,
  airport: string | undefined,
  date: string | undefined,
  time: string | undefined,
): AirportEndpoint {
  const next: AirportEndpoint = { ...existing };
  if (date !== undefined) next.date = date;
  if (time !== undefined) next.time = time;
  if (airport !== undefined && existing?.airport?.iata?.toUpperCase() !== airport.toUpperCase()) {
    next.airport = resolveAirport(trip, airport);
  }
  return next;
}

function flightInfoOps(
  trip: TripPlan,
  blockPath: (string | number)[],
  block: FlightBlock,
  flightNumber: string | undefined,
): Json0Op[] {
  if (flightNumber === undefined) return [];
  const existing = block.flightInfo;
  const resolved = resolveFlightDesignator(trip, flightNumber, existing?.airline);
  const sameAirline =
    !resolved.airline ||
    (!!existing?.airline &&
      (resolved.airline.iata
        ? existing.airline.iata?.toUpperCase() === resolved.airline.iata
        : existing.airline.name?.toLowerCase() === resolved.airline.name?.toLowerCase()));
  const airline = sameAirline ? existing?.airline : resolved.airline;

  if (!existing || typeof existing !== "object") {
    const flightInfo: NonNullable<FlightBlock["flightInfo"]> = airline
      ? { airline, number: resolved.number }
      : { number: resolved.number };
    const op: Json0Op = { p: [...blockPath, "flightInfo"], oi: flightInfo };
    if ("flightInfo" in block) op.od = existing ?? null;
    return [op];
  }

  const ops: Json0Op[] = [];
  if (!sameAirline && airline) {
    const op: Json0Op = { p: [...blockPath, "flightInfo", "airline"], oi: airline };
    if ("airline" in existing) op.od = existing.airline;
    ops.push(op);
  }
  if (`${existing.number ?? ""}`.toLowerCase() !== `${resolved.number}`.toLowerCase()) {
    const op: Json0Op = { p: [...blockPath, "flightInfo", "number"], oi: resolved.number };
    if ("number" in existing) op.od = existing.number;
    ops.push(op);
  }
  return ops;
}

function endpointOps(
  blockPath: (string | number)[],
  block: FlightBlock,
  key: EndpointKey,
  next: AirportEndpoint,
): Json0Op[] {
  const existing = block[key] as Record<string, unknown> | undefined | null;
  if (!existing || typeof existing !== "object") {
    const op: Json0Op = { p: [...blockPath, key], oi: next };
    if (key in block) op.od = existing ?? null;
    return Object.keys(next).length > 0 ? [op] : [];
  }
  const ops: Json0Op[] = [];
  for (const field of ["date", "time", "airport"] as const) {
    const value = next[field];
    if (value === undefined || value === existing[field]) continue;
    const op: Json0Op = { p: [...blockPath, key, field], oi: value };
    if (field in existing) op.od = existing[field];
    ops.push(op);
  }
  return ops;
}

function confirmationOps(
  blockPath: (string | number)[],
  block: FlightBlock,
  confirmation: string | undefined,
): Json0Op[] {
  if (confirmation === undefined) return [];
  const value = confirmation.trim();
  const path = [...blockPath, "confirmationNumber"];
  const hasExisting = "confirmationNumber" in block;
  if ((block.confirmationNumber ?? "") === value) return [];
  if (!value) return hasExisting ? [{ p: path, od: block.confirmationNumber }] : [];
  const op: Json0Op = { p: path, oi: value };
  if (hasExisting) op.od = block.confirmationNumber;
  return [op];
}

function notesOps(
  blockPath: (string | number)[],
  block: FlightBlock,
  notes: string | undefined,
): Json0Op[] {
  if (notes === undefined) return [];
  const path = [...blockPath, "text"];
  if (block.text && Array.isArray(block.text.ops)) {
    return [{ p: path, t: "rich-text", o: buildNoteReplaceDelta(block.text, notes) }];
  }
  const op: Json0Op = { p: path, oi: buildNoteDelta(notes) };
  if ("text" in block) op.od = block.text ?? null;
  return [op];
}
