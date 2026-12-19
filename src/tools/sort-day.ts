import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { resolveDay } from "../resolvers/day.js";
import type { Block } from "../types.js";
import { findDaySectionByDate, submitOp } from "./shared.js";

export const sortDayInputSchema = z.object({
  trip_key: z.string().min(1).describe("The trip containing the day to sort."),
  day: z
    .string()
    .min(1)
    .describe("Itinerary day to sort ('day 2', 'May 4', or ISO date '2026-05-04')."),
});

export const sortDayDescription = `
Puts the timed stops of one itinerary day into chronological order by start time.

Only blocks that have a start time move, and only among the positions timed blocks already
occupy. Notes, checklists, and places without a start time keep their exact positions, so a
note at the top of the day stays at the top. Stops with the same start time keep their current
relative order. Every block moves intact, with its note, times, and other metadata.

Use after adding or re-timing stops out of order. Returns a confirmation, or says the day was
already in order.
`.trim();

type Args = z.infer<typeof sortDayInputSchema>;

const START_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function startMinutes(block: Block): number | null {
  const startTime = (block as { startTime?: unknown }).startTime;
  if (typeof startTime !== "string") return null;
  const match = START_TIME.exec(startTime);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Block ids in their sorted order. Timed blocks are re-dealt into the slots that timed blocks
 * held before; untimed blocks keep their indices, because day-level notes are often pinned
 * at the top on purpose.
 */
export function computeSortedOrder(blocks: Block[]): number[] {
  const timed = blocks.flatMap((block, index) => {
    const minutes = startMinutes(block);
    return minutes === null ? [] : [{ id: block.id, index, minutes }];
  });
  const sortedTimed = [...timed].sort((a, b) => a.minutes - b.minutes || a.index - b.index);
  const order = blocks.map((block) => block.id);
  timed.forEach((slot, i) => {
    order[slot.index] = sortedTimed[i]!.id;
  });
  return order;
}

/**
 * JSON0 list-move ops that turn `currentIds` into `desiredIds`. The server applies an op array
 * sequentially, so each op's source index is computed against the order left by the ops
 * before it.
 */
export function computeMoveOps(
  blocksPath: (string | number)[],
  currentIds: number[],
  desiredIds: number[],
): Json0Op[] {
  const work = [...currentIds];
  const ops: Json0Op[] = [];
  for (let i = 0; i < desiredIds.length; i++) {
    const wantId = desiredIds[i]!;
    if (work[i] === wantId) continue;
    const from = work.indexOf(wantId, i);
    if (from === -1) continue;
    ops.push({ p: [...blocksPath, from], lm: i });
    const [moved] = work.splice(from, 1);
    work.splice(i, 0, moved!);
  }
  return ops;
}

export async function sortDay(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const trip = entry.snapshot;
      const day = resolveDay(trip, args.day);
      const found = findDaySectionByDate(trip, day.date!);
      if (!found) {
        throw new WanderlogError(`Day "${args.day}" not found in trip`, "day_not_found");
      }

      const desiredIds = computeSortedOrder(found.section.blocks);
      const ops = computeMoveOps(
        ["itinerary", "sections", found.index, "blocks"],
        found.section.blocks.map((block) => block.id),
        desiredIds,
      );

      if (ops.length > 0) {
        await submit(ops);
        const afterIds =
          entry.snapshot.itinerary.sections[found.index]?.blocks.map((block) => block.id) ?? [];
        if (afterIds.join(",") !== desiredIds.join(",")) {
          throw new WanderlogError("Sorted day does not match the expected order", "stale_target");
        }
      }

      return { date: found.section.date, moves: ops.length, tripTitle: trip.title };
    });

    const text =
      result.moves === 0
        ? `Day ${result.date} in "${result.tripTitle}" is already in chronological order.`
        : `Sorted day ${result.date} in "${result.tripTitle}" into chronological order (${result.moves} move${result.moves === 1 ? "" : "s"}).`;
    return { content: [{ type: "text", text }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
