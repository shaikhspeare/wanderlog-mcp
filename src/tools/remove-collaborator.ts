import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError } from "../errors.js";
import { memberLabel, resolveMember } from "./collaborators-shared.js";
import { errorResult, textResult, type ToolResult } from "./result.js";

export const removeCollaboratorInputSchema = {
  trip_key: z.string().min(1).describe("The trip to remove someone from."),
  collaborator: z
    .string()
    .min(1)
    .describe(
      "Display name or @username of the collaborator, as listed by wanderlog_list_collaborators.",
    ),
};

export const removeCollaboratorDescription = `
Removes a collaborator's edit access to a trip. DESTRUCTIVE for that person's access: confirm
with the user first. The trip owner cannot be removed. Naming yourself on someone else's trip
makes you leave it.
`.trim();

export async function removeCollaborator(
  ctx: AppContext,
  args: { trip_key: string; collaborator: string },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    const person = resolveMember(trip, args.collaborator, ctx.userId);
    if (person.id === trip.userId) {
      throw new WanderlogError(
        `${memberLabel(person)} owns "${trip.title}" and cannot be removed.`,
        "cannot_remove_owner",
      );
    }
    await ctx.rest.removeCollaborator(args.trip_key, person.id);
    ctx.tripCache.invalidate(args.trip_key);
    const leaving = person.id === ctx.userId;
    return textResult(
      leaving
        ? `You left "${trip.title}".`
        : `Removed ${memberLabel(person)} from "${trip.title}".`,
    );
  } catch (err) {
    return errorResult(err);
  }
}
