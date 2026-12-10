import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { flightCode, resolveBookingRef } from "../resolvers/booking-ref.js";
import type { FlightBlock } from "../types.js";
import { notesOp, patchObject, sameList, setField } from "./bookings-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { assertBlockAtPath, submitOp, validateChronology } from "./shared.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:mm");

export const updateFlightInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the flight."),
  flight: z
    .string()
    .min(1)
    .describe(
      "Which flight: flight number ('VN601'), route ('SGN BKK'), 'the flight', or '2nd flight'.",
    ),
  depart_date: date.optional(),
  depart_time: time.optional().describe("Local departure time, 24h."),
  arrive_date: date.optional(),
  arrive_time: time.optional().describe("Local arrival time, 24h."),
  confirmation_number: z.string().optional().describe("Booking reference. Empty string clears it."),
  traveler_names: z.array(z.string()).optional().describe("Passenger names (replaces the list)."),
  notes: z.string().optional().describe("Replace the notes on the flight (Markdown)."),
};

export const updateFlightDescription = `
Changes a flight in a trip: departure/arrival dates and times, booking reference, passenger
names or notes. Only the fields you pass change. To change the flight number or airports,
remove the flight with wanderlog_remove_booking and add the new one with wanderlog_add_flight.
`.trim();

type Args = {
  trip_key: string;
  flight: string;
  depart_date?: string;
  depart_time?: string;
  arrive_date?: string;
  arrive_time?: string;
  confirmation_number?: string;
  traveler_names?: string[];
  notes?: string;
};

export async function updateFlight(ctx: AppContext, args: Args): Promise<ToolResult> {
  try {
    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const match = resolveBookingRef(entry.snapshot, args.flight, "flight");
      const block = assertBlockAtPath(
        entry.snapshot,
        match.sectionIndex,
        match.blockIndex,
        match.block.id,
      ) as FlightBlock;
      const depart = block.depart as Record<string, unknown> | undefined;
      const arrive = block.arrive as Record<string, unknown> | undefined;
      const dd = args.depart_date ?? block.depart?.date;
      const dt = args.depart_time ?? block.depart?.time;
      const ad = args.arrive_date ?? block.arrive?.date;
      const at = args.arrive_time ?? block.arrive?.time;
      if (dd && dt && ad && at) validateChronology("depart", dd, dt, "arrive", ad, at);
      else if (!dd)
        throw new WanderlogValidationError("The flight has no departure date; pass depart_date.");

      const base = ["itinerary", "sections", match.sectionIndex, "blocks", match.blockIndex];
      const ops: Json0Op[] = [
        ...patchObject(base, "depart", depart, { date: args.depart_date, time: args.depart_time }),
        ...patchObject(base, "arrive", arrive, { date: args.arrive_date, time: args.arrive_time }),
      ];
      if (
        args.confirmation_number !== undefined &&
        args.confirmation_number !== block.confirmationNumber
      ) {
        ops.push(
          setField(
            [...base, "confirmationNumber"],
            block.confirmationNumber,
            args.confirmation_number,
          ),
        );
      }
      if (args.traveler_names && !sameList(block.travelerNames, args.traveler_names)) {
        ops.push(setField([...base, "travelerNames"], block.travelerNames, args.traveler_names));
      }
      if (args.notes !== undefined) ops.push(notesOp(base, block.text, args.notes));
      if (ops.length > 0) await submit(ops);
      return { code: flightCode(block), changed: ops.length };
    });
    if (result.changed === 0)
      return textResult(`Flight ${result.code} already has those details. No changes made.`);
    const changes = [
      (args.depart_date || args.depart_time) &&
        `departs ${[args.depart_date, args.depart_time].filter(Boolean).join(" ")}`,
      (args.arrive_date || args.arrive_time) &&
        `arrives ${[args.arrive_date, args.arrive_time].filter(Boolean).join(" ")}`,
      args.confirmation_number !== undefined && "booking reference",
      args.traveler_names && `passengers (${args.traveler_names.length})`,
      args.notes !== undefined && "notes",
    ].filter(Boolean);
    return textResult(`Updated flight ${result.code}: ${changes.join(", ")}.`);
  } catch (err) {
    return errorResult(err);
  }
}
