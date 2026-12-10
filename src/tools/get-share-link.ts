import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const getShareLinkInputSchema = {
  trip_key: z.string().min(1).describe("The trip to share."),
  access: z
    .enum(["view", "edit"])
    .default("view")
    .describe("'view' (default) gives a read-only link; 'edit' gives the trip's edit link."),
  show_notes: z
    .boolean()
    .default(true)
    .describe("View links only: include notes in what viewers see. Default true."),
  show_reservations: z
    .boolean()
    .default(false)
    .describe(
      "View links only: include reservations (flights, hotels, transit, confirmation numbers). Default false.",
    ),
};

export const getShareLinkDescription = `
Returns a link for sharing a trip. A view link is read-only and works for anyone who has it,
even if the trip is private; choose whether viewers see notes and reservations. An edit link
lets anyone who opens it edit the trip, so share it only with organisers — for named people,
wanderlog_invite_collaborators is safer.
`.trim();

export async function getShareLink(
  ctx: AppContext,
  args: {
    trip_key: string;
    access?: "view" | "edit";
    show_notes?: boolean;
    show_reservations?: boolean;
  },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    if ((args.access ?? "view") === "edit") {
      return textResult(
        `${ctx.config.baseUrl}/plan/${trip.editKey ?? trip.key}\nEdit link for "${trip.title}": anyone who opens it can change the trip.`,
      );
    }
    const showNotes = args.show_notes ?? true;
    const showReservations = args.show_reservations ?? false;
    const key = await ctx.rest.getViewShareKey(args.trip_key, { showNotes, showReservations });
    const shows = [
      showNotes ? "notes shown" : "notes hidden",
      showReservations ? "reservations shown" : "reservations hidden",
    ].join(", ");
    return textResult(
      `${ctx.config.baseUrl}/view/${key}\nRead-only link for "${trip.title}" (${shows}). Anyone with the link can view it.`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
