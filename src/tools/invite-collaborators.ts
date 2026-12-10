import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const MAX_INVITES_PER_CALL = 10;

export const inviteCollaboratorsInputSchema = {
  trip_key: z.string().min(1).describe("The trip to invite people to."),
  emails: z
    .array(z.string().trim().email())
    .min(1)
    .max(MAX_INVITES_PER_CALL)
    .describe(`Email addresses to invite (at most ${MAX_INVITES_PER_CALL} per call).`),
  message: z
    .string()
    .max(1000)
    .optional()
    .describe("Optional personal message for the invite email."),
};

export const inviteCollaboratorsDescription = `
Emails invitations to edit a trip. Wanderlog sends a real email to each address, so confirm the
list with the user first. People who accept can EDIT the trip. For people who only need to read
the plan, share a view-only link from wanderlog_get_share_link instead.

At most ${MAX_INVITES_PER_CALL} addresses per call; for a large group, send several small batches.
`.trim();

export async function inviteCollaborators(
  ctx: AppContext,
  args: { trip_key: string; emails: string[]; message?: string },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    const emails = [...new Set(args.emails.map((e) => e.trim().toLowerCase()))];
    await ctx.rest.sendInvites(args.trip_key, emails, args.message ?? "");
    return textResult(
      `Sent ${emails.length} invite(s) to edit "${trip.title}": ${emails.join(", ")}.\nThey appear under pending invites in wanderlog_list_collaborators until accepted.`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
