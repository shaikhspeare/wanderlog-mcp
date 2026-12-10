import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { resolveBookingRef } from "../resolvers/booking-ref.js";
import type { PlaceBlock } from "../types.js";
import { notesOp, patchObject, sameList } from "./bookings-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { assertBlockAtPath, isValidDate, submitOp } from "./shared.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const updateHotelInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the hotel."),
  hotel: z
    .string()
    .min(1)
    .describe(
      "Which hotel: its name, 'the hotel' when there is one, or an ordinal like '2nd hotel'.",
    ),
  check_in: date.optional().describe("New check-in date."),
  check_out: date.optional().describe("New check-out date."),
  confirmation_number: z
    .string()
    .optional()
    .describe("Booking confirmation number. Empty string clears it."),
  traveler_names: z
    .array(z.string())
    .optional()
    .describe("Guest names on the booking (replaces the list)."),
  notes: z.string().optional().describe("Replace the notes on the hotel (Markdown)."),
};

export const updateHotelDescription = `
Changes a hotel booking in a trip: check-in/check-out dates, confirmation number, guest names
or notes. Only the fields you pass change. To move to a different hotel, remove this one with
wanderlog_remove_booking and add the new one with wanderlog_add_hotel.
`.trim();

type Args = {
  trip_key: string;
  hotel: string;
  check_in?: string;
  check_out?: string;
  confirmation_number?: string;
  traveler_names?: string[];
  notes?: string;
};

export async function updateHotel(ctx: AppContext, args: Args): Promise<ToolResult> {
  try {
    for (const [label, d] of [
      ["check_in", args.check_in],
      ["check_out", args.check_out],
    ] as const) {
      if (d !== undefined && !isValidDate(d)) {
        throw new WanderlogValidationError(`Invalid ${label}: "${d}".`);
      }
    }
    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const match = resolveBookingRef(entry.snapshot, args.hotel, "hotel");
      const block = assertBlockAtPath(
        entry.snapshot,
        match.sectionIndex,
        match.blockIndex,
        match.block.id,
      ) as PlaceBlock;
      const hotel = block.hotel as unknown as Record<string, unknown> | undefined;
      const checkIn = args.check_in ?? block.hotel?.checkIn ?? undefined;
      const checkOut = args.check_out ?? block.hotel?.checkOut ?? undefined;
      if (checkIn && checkOut && checkOut <= checkIn) {
        throw new WanderlogValidationError(
          `check_out (${checkOut}) must be after check_in (${checkIn}).`,
        );
      }
      const base = ["itinerary", "sections", match.sectionIndex, "blocks", match.blockIndex];
      const patch: Record<string, unknown> = {
        checkIn: args.check_in,
        checkOut: args.check_out,
        confirmationNumber:
          args.confirmation_number === undefined ? undefined : args.confirmation_number || null,
      };
      if (args.traveler_names && !sameList(hotel?.travelerNames, args.traveler_names)) {
        patch.travelerNames = args.traveler_names;
      }
      const ops: Json0Op[] = patchObject(base, "hotel", hotel, patch);
      if (args.notes !== undefined) ops.push(notesOp(base, block.text, args.notes));
      if (ops.length > 0) await submit(ops);
      return { name: block.place.name, changed: ops.length };
    });
    if (result.changed === 0)
      return textResult(`${result.name} already has those details. No changes made.`);
    const changes = [
      args.check_in && `check-in ${args.check_in}`,
      args.check_out && `check-out ${args.check_out}`,
      args.confirmation_number !== undefined && "confirmation number",
      args.traveler_names && `guests (${args.traveler_names.length})`,
      args.notes !== undefined && "notes",
    ].filter(Boolean);
    return textResult(`Updated hotel ${result.name}: ${changes.join(", ")}.`);
  } catch (err) {
    return errorResult(err);
  }
}
