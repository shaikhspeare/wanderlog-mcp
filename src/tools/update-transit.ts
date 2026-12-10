import { z } from "zod";
import type { AppContext } from "../context.js";
import type { Json0Op } from "../ot/apply.js";
import { resolveBookingRef } from "../resolvers/booking-ref.js";
import type { TransitBlock } from "../types.js";
import { notesOp, patchObject, sameList, setField } from "./bookings-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { assertBlockAtPath, resolveEndpointPlace, submitOp, validateChronology } from "./shared.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:mm");

export const updateTransitInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the leg."),
  transit: z
    .string()
    .min(1)
    .describe(
      "Which train/bus/ferry: 'the train', carrier, a station name, 'train to Ayutthaya', or '2nd bus'.",
    ),
  carrier: z.string().min(1).optional().describe("New operator name."),
  from: z
    .string()
    .min(1)
    .optional()
    .describe("New departure station/terminal, searched near the trip."),
  to: z
    .string()
    .min(1)
    .optional()
    .describe("New arrival station/terminal, searched near the trip."),
  depart_date: date.optional(),
  depart_time: time.optional(),
  arrive_date: date.optional(),
  arrive_time: time.optional(),
  confirmation_number: z.string().optional().describe("Booking reference. Empty string clears it."),
  traveler_names: z.array(z.string()).optional().describe("Passenger names (replaces the list)."),
  notes: z.string().optional().describe("Replace the notes on the leg (Markdown)."),
};

export const updateTransitDescription = `
Changes a train, bus or ferry leg: operator, departure/arrival station, dates and times,
booking reference, passenger names or notes. Only the fields you pass change. Use it to fix a
station that wanderlog_add_transit matched wrongly — check the returned station names.
`.trim();

type Args = {
  trip_key: string;
  transit: string;
  carrier?: string;
  from?: string;
  to?: string;
  depart_date?: string;
  depart_time?: string;
  arrive_date?: string;
  arrive_time?: string;
  confirmation_number?: string;
  traveler_names?: string[];
  notes?: string;
};

export async function updateTransit(ctx: AppContext, args: Args): Promise<ToolResult> {
  try {
    const entryForSearch = await ctx.tripCache.getEntry(args.trip_key);
    const fromPlace = args.from
      ? await resolveEndpointPlace(ctx, entryForSearch.snapshot, entryForSearch.geos, args.from)
      : undefined;
    const toPlace = args.to
      ? await resolveEndpointPlace(ctx, entryForSearch.snapshot, entryForSearch.geos, args.to)
      : undefined;

    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const match = resolveBookingRef(entry.snapshot, args.transit, "transit");
      const block = assertBlockAtPath(
        entry.snapshot,
        match.sectionIndex,
        match.blockIndex,
        match.block.id,
      ) as TransitBlock;
      const dd = args.depart_date ?? block.depart?.date;
      const dt = args.depart_time ?? block.depart?.time;
      const ad = args.arrive_date ?? block.arrive?.date;
      const at = args.arrive_time ?? block.arrive?.time;
      if (dd && dt && ad && at) validateChronology("depart", dd, dt, "arrive", ad, at);

      const base = ["itinerary", "sections", match.sectionIndex, "blocks", match.blockIndex];
      const ops: Json0Op[] = [
        ...patchObject(base, "depart", block.depart as Record<string, unknown> | undefined, {
          place: fromPlace,
          date: args.depart_date,
          time: args.depart_time,
        }),
        ...patchObject(base, "arrive", block.arrive as Record<string, unknown> | undefined, {
          place: toPlace,
          date: args.arrive_date,
          time: args.arrive_time,
        }),
      ];
      if (args.carrier !== undefined && args.carrier !== block.carrier) {
        ops.push(setField([...base, "carrier"], block.carrier, args.carrier));
      }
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
      return { type: block.type, changed: ops.length };
    });
    if (result.changed === 0)
      return textResult(`That ${result.type} already has those details. No changes made.`);
    const changes = [
      args.carrier && `operator ${args.carrier}`,
      fromPlace && `from ${fromPlace.name}`,
      toPlace && `to ${toPlace.name}`,
      (args.depart_date || args.depart_time) &&
        `departs ${[args.depart_date, args.depart_time].filter(Boolean).join(" ")}`,
      (args.arrive_date || args.arrive_time) &&
        `arrives ${[args.arrive_date, args.arrive_time].filter(Boolean).join(" ")}`,
      args.confirmation_number !== undefined && "booking reference",
      args.traveler_names && `passengers (${args.traveler_names.length})`,
      args.notes !== undefined && "notes",
    ].filter(Boolean);
    return textResult(`Updated ${result.type}: ${changes.join(", ")}.`);
  } catch (err) {
    return errorResult(err);
  }
}
