import { z } from "zod";
import type { AppContext } from "../context.js";
import type { TripInvite } from "../types.js";
import { memberLabel, tripMembers } from "./collaborators-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const listCollaboratorsInputSchema = {
  trip_key: z.string().min(1).describe("The trip whose collaborators to list."),
};

export const listCollaboratorsDescription = `
Lists who can edit a trip (owner and collaborators) and the email invites still pending.
`.trim();

function inviteLabel(invite: TripInvite): string {
  const who =
    [invite.email, invite.inviteeEmail, invite.invitee].find(
      (v): v is string => typeof v === "string" && v.length > 0,
    ) ?? "(unknown invitee)";
  const when =
    typeof invite.createdAt === "string" ? ` · sent ${invite.createdAt.slice(0, 10)}` : "";
  return `${who}${when}`;
}

export async function listCollaborators(
  ctx: AppContext,
  args: { trip_key: string },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    const invites = await ctx.rest.listInvites(args.trip_key);
    const lines = [`Collaborators on "${trip.title}":`];
    for (const person of tripMembers(trip)) {
      const tags = [
        person.id === trip.userId ? "owner" : null,
        person.id === ctx.userId ? "you" : null,
      ].filter(Boolean);
      lines.push(`• ${memberLabel(person)}${tags.length ? ` — ${tags.join(", ")}` : ""}`);
    }
    lines.push("");
    if (invites.length === 0) {
      lines.push("No pending invites.");
    } else {
      lines.push(`Pending invites (${invites.length}):`);
      for (const invite of invites) lines.push(`• ${inviteLabel(invite)}`);
    }
    return textResult(lines.join("\n"));
  } catch (err) {
    return errorResult(err);
  }
}
