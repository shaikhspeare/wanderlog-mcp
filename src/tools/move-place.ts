import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogNotFoundError, WanderlogValidationError } from "../errors.js";
import { applyOp, type Json0Op } from "../ot/apply.js";
import { resolvePlaceRef } from "../resolvers/place-ref.js";
import { isPlaceBlock, type PlaceBlock, type TripPlan } from "../types.js";
import {
  placeInsertionIndex,
  resolveOrganizationTarget,
  validatePosition,
} from "./organization-shared.js";
import { describeSection, findBlockById, submitOp } from "./shared.js";

const MAX_BATCH = 100;

export const movePlaceInputSchema = z.object({
  trip_key: z.string().min(1).describe("The trip containing the place to move."),
  place_ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Natural-language place reference. Narrow repeated names with an ordinal, a day or a list: '2nd Starbucks on day 3', 'Louvre in Places to visit'. Provide exactly one of place_ref and place_refs.",
    ),
  place_refs: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_BATCH)
    .optional()
    .describe(
      `Several place references to move to the same destination in one atomic change (up to ${MAX_BATCH}), in the order given. Every reference is resolved first; if any is missing, ambiguous or repeated, nothing moves. Prefer this over repeated single moves.`,
    ),
  target_section: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Destination list, such as 'Museums', 'Food & Drink' or 'Places to visit'. Matching is forgiving (case, punctuation, plurals); part of a name works only when exactly one list contains it, and the result then says so. Provide exactly one of target_section and target_day.",
    ),
  target_day: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Destination day ('day 2', 'May 4', or '2026-05-04'). Provide exactly one of target_section and target_day.",
    ),
  position: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Optional 1-based position among places in the destination. Omit to place it last. With place_refs, the places are inserted consecutively starting here.",
    ),
});

export const movePlaceDescription = `
Moves existing places to a custom list (e.g. "Museums"), "Places to visit", or a dated itinerary
day without recreating them. The exact blocks move, keeping notes, start/end times, images,
linked expenses and all other metadata, and the change shows up live in the Wanderlog app.

Use place_ref for one place or place_refs to move many in one atomic call. Provide exactly one
of target_section and target_day. Call wanderlog_list_sections to see the trip's lists.

References must resolve uniquely. Narrow repeated names with an ordinal ("2nd Starbucks"), a day
("Starbucks on day 3") or a list ("Louvre in Places to visit"). Missing, ambiguous or repeated
references are rejected without changes. The optional position is 1-based among places at the
destination; omitted means last.
`.trim();

type Args = z.infer<typeof movePlaceInputSchema>;

type MoveOutcome = { placeName: string; sourceLabel: string; position: number; moved: boolean };

function describeCandidates(candidates: ReturnType<typeof resolvePlaceRef>): string {
  if (candidates.kind !== "ambiguous") return "";
  return candidates.candidates
    .map((candidate, index) => {
      const name = isPlaceBlock(candidate.block)
        ? candidate.block.place.name
        : `${candidate.block.type} block`;
      return `${index + 1}. ${name} in ${describeSection(candidate.section)}`;
    })
    .join("; ");
}

function resolvePlaces(trip: TripPlan, refs: string[]): PlaceBlock[] {
  if (refs.length === 1) {
    const ref = refs[0]!;
    const resolved = resolvePlaceRef(trip, ref);
    if (resolved.kind === "none") throw new WanderlogNotFoundError("Place", ref);
    if (resolved.kind === "ambiguous") {
      throw new WanderlogValidationError(
        `Place reference "${ref}" is ambiguous: ${describeCandidates(resolved)}. Retry with an ordinal, a day filter ("on day 2") or a list filter ("in Places to visit").`,
      );
    }
    if (!isPlaceBlock(resolved.match.block)) {
      throw new WanderlogValidationError(
        `"${ref}" identifies a ${resolved.match.block.type} block, not a place.`,
      );
    }
    return [resolved.match.block];
  }

  const problems: string[] = [];
  const blocks: PlaceBlock[] = [];
  const seen = new Map<number, string>();
  for (const ref of refs) {
    const resolved = resolvePlaceRef(trip, ref);
    if (resolved.kind === "none") {
      problems.push(`"${ref}": not found`);
    } else if (resolved.kind === "ambiguous") {
      problems.push(`"${ref}": ambiguous (${describeCandidates(resolved)})`);
    } else if (!isPlaceBlock(resolved.match.block)) {
      problems.push(`"${ref}": is a ${resolved.match.block.type} block, not a place`);
    } else if (seen.has(resolved.match.block.id)) {
      problems.push(`"${ref}": same place as "${seen.get(resolved.match.block.id)}"`);
    } else {
      seen.set(resolved.match.block.id, ref);
      blocks.push(resolved.match.block);
    }
  }
  if (problems.length > 0) {
    throw new WanderlogValidationError(
      `No places were moved. Fix these references and retry: ${problems.join("; ")}. Narrow repeated names with an ordinal, "on day N" or "in <list>".`,
    );
  }
  return blocks;
}

export async function movePlace(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    if ((args.place_ref === undefined) === (args.place_refs === undefined)) {
      throw new WanderlogValidationError("Provide exactly one of place_ref and place_refs.");
    }
    const refs = args.place_refs ?? [args.place_ref!];

    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const trip = entry.snapshot;
      const blocks = resolvePlaces(trip, refs);
      const target = resolveOrganizationTarget(trip, {
        section: args.target_section,
        day: args.target_day,
      });

      // Ops are computed against a locally advanced copy so later moves see the
      // indices left by earlier ones, then submitted together as one atomic change.
      let working = trip;
      const ops: Json0Op[] = [];
      const outcomes: MoveOutcome[] = [];
      blocks.forEach((block, i) => {
        const source = findBlockById(working, block.id)!;
        const targetIndex = working.itinerary.sections.findIndex(
          (section) => section.id === target.section.id,
        );
        const targetSection = working.itinerary.sections[targetIndex]!;
        const sameSection = source.section.id === target.section.id;
        const targetPlaceCount = targetSection.blocks.filter(isPlaceBlock).length;
        const maxPosition = sameSection ? targetPlaceCount : targetPlaceCount + 1;
        const position = args.position !== undefined ? args.position + i : maxPosition;
        validatePosition(position, maxPosition, "Destination position");

        const outcome = {
          placeName: block.place.name,
          sourceLabel: describeSection(source.section),
          position,
        };
        const currentPlacePosition = source.section.blocks
          .slice(0, source.blockIndex + 1)
          .filter(isPlaceBlock).length;
        if (sameSection && currentPlacePosition === position) {
          outcomes.push({ ...outcome, moved: false });
          return;
        }

        const remainingBlocks = sameSection
          ? targetSection.blocks.filter((_block, index) => index !== source.blockIndex)
          : targetSection.blocks;
        const destinationBlockIndex = placeInsertionIndex(remainingBlocks, position);
        const sourcePath = [
          "itinerary",
          "sections",
          source.sectionIndex,
          "blocks",
          source.blockIndex,
        ];
        const step: Json0Op[] = sameSection
          ? [{ p: sourcePath, lm: destinationBlockIndex }]
          : [
              { p: sourcePath, ld: source.block },
              {
                p: ["itinerary", "sections", targetIndex, "blocks", destinationBlockIndex],
                li: source.block,
              },
            ];
        working = applyOp(working, step);
        ops.push(...step);
        outcomes.push({ ...outcome, moved: true });
      });

      if (ops.length > 0) await submit(ops);

      for (const block of blocks) {
        const current = findBlockById(entry.snapshot, block.id);
        if (
          !current ||
          current.section.id !== target.section.id ||
          !isDeepStrictEqual(current.block, block)
        ) {
          throw new WanderlogError(
            `Moved place "${block.place.name}" could not be verified with all metadata intact`,
            "stale_target",
          );
        }
      }

      return { outcomes, targetLabel: target.label, tripTitle: trip.title };
    });

    const { outcomes, targetLabel, tripTitle } = result;
    if (outcomes.length === 1) {
      const only = outcomes[0]!;
      const action = only.moved ? "Moved" : "Already positioned";
      return {
        content: [
          {
            type: "text",
            text: `${action} ${only.placeName} from ${only.sourceLabel} to ${targetLabel} at place position ${only.position} in "${tripTitle}".`,
          },
        ],
      };
    }
    const moved = outcomes.filter((o) => o.moved);
    const lines = outcomes.map(
      (o) =>
        `  ${o.position}. ${o.placeName} (${o.moved ? `from ${o.sourceLabel}` : "already there"})`,
    );
    return {
      content: [
        {
          type: "text",
          text: `Moved ${moved.length} of ${outcomes.length} places to ${targetLabel} in "${tripTitle}" in one change:\n${lines.join("\n")}`,
        },
      ],
    };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
