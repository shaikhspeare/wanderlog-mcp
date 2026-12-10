import { z } from "zod";
import type { AppContext } from "../context.js";
import { BOOKING_KINDS, type BookingKind, resolveBookingRef } from "../resolvers/booking-ref.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { assertBlockAtPath, submitOp } from "./shared.js";

export const removeBookingInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the booking."),
  booking: z
    .string()
    .min(1)
    .describe(
      "Which booking: 'VN601', 'the hotel', 'Riva Surya', 'train to Ayutthaya', '2nd flight'…",
    ),
  kind: z
    .enum(BOOKING_KINDS)
    .optional()
    .describe("Narrow the search to flights, hotels, transit (train/bus/ferry) or rental cars."),
};

export const removeBookingDescription = `
Removes a flight, hotel, train/bus/ferry leg or rental car from a trip. DESTRUCTIVE: confirm
with the user first, and consider wanderlog_backup_trip. Expenses linked to it are kept.
`.trim();

export async function removeBooking(
  ctx: AppContext,
  args: { trip_key: string; booking: string; kind?: BookingKind },
): Promise<ToolResult> {
  try {
    const label = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const match = resolveBookingRef(entry.snapshot, args.booking, args.kind);
      const block = assertBlockAtPath(
        entry.snapshot,
        match.sectionIndex,
        match.blockIndex,
        match.block.id,
      );
      await submit([
        { p: ["itinerary", "sections", match.sectionIndex, "blocks", match.blockIndex], ld: block },
      ]);
      return match.label;
    });
    return textResult(`Removed ${label}.`);
  } catch (err) {
    return errorResult(err);
  }
}
