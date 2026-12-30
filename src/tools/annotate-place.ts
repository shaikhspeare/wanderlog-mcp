import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { resolvePlaceRef } from "../resolvers/place-ref.js";
import { deltaPlainText, NOTE_MARKDOWN_HINT } from "../rich-text.js";
import { isPlaceBlock, type QuillDelta } from "../types.js";
import {
  buildNoteDelta,
  buildNoteReplaceDelta,
  findBlockById,
  normalizeNote,
  submitOp,
  validateTimeInputs,
} from "./shared.js";

export const annotatePlaceInputSchema = {
  trip_key: z.string().min(1).describe("The trip containing the place."),
  place: z
    .string()
    .min(1)
    .describe(
      "Natural-language reference to the place. Examples: 'Sensō-ji', 'the hotel', 'Queenstown Gardens on day 2'. Supports ordinals for duplicates: '2nd Starbucks'.",
    ),
  note: z
    .string()
    .optional()
    .describe(
      `Set or replace the inline note on this place. Practical context: transit, tips, timing, what to see. ${NOTE_MARKDOWN_HINT} To keep existing formatting, start from the note as wanderlog_get_trip renders it (Markdown, detailed format, minus the six spaces it indents continuation lines with) and write it back whole.`,
    ),
  start_time: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "must be HH:mm")
    .optional()
    .describe("Set or replace the start time (HH:mm format)."),
  end_time: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "must be HH:mm")
    .optional()
    .describe("Set or replace the end time (HH:mm format)."),
};

export const annotatePlaceDescription = `
Updates an existing place in a Wanderlog trip with an inline note, start/end time, or both.
Use this to enrich places that were already added — set practical context, scheduled times,
or both in one call.

At least one of note, start_time, or end_time must be provided.

The place is resolved by natural-language reference (same syntax as wanderlog_remove_place).
If ambiguous, returns a disambiguation list without making changes.
`.trim();

type Args = {
  trip_key: string;
  place: string;
  note?: string;
  start_time?: string;
  end_time?: string;
};

export async function annotatePlace(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    validateTimeInputs(args.start_time, args.end_time);
    if (!args.note && !args.start_time && !args.end_time) {
      throw new WanderlogValidationError(
        "At least one of note, start_time, or end_time must be provided",
      );
    }

    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const resolved = resolvePlaceRef(entry.snapshot, args.place);
      if (resolved.kind === "none") {
        throw new WanderlogError(
          `No place matching "${args.place}" found in "${entry.snapshot.title}"`,
          "place_ref_not_found",
          {
            hint: "Check the place name or use wanderlog_get_trip to see what's in the itinerary.",
            followUps: [
              `Call wanderlog_get_trip with trip_key "${args.trip_key}" to see all places.`,
            ],
          },
        );
      }
      if (resolved.kind === "ambiguous") {
        const lines = resolved.candidates.map((c, i) => {
          const name = isPlaceBlock(c.block) ? c.block.place.name : `block #${c.block.id}`;
          const loc = c.section.date ? `day ${c.section.date}` : c.section.heading || "unscheduled";
          return `  ${i + 1}. ${name} (${loc})`;
        });
        return {
          response: {
            content: [
              {
                type: "text" as const,
                text: `Multiple places match "${args.place}":\n${lines.join("\n")}\n\nRetry with a more specific reference or an ordinal prefix (e.g. "1st ${args.place}").`,
              },
            ],
          },
        };
      }

      const { sectionIndex, blockIndex, block } = resolved.match;
      const blockId = block.id;
      const placeName = isPlaceBlock(block) ? block.place.name : `block #${blockId}`;
      const fields = block as Record<string, unknown>;
      const blockPath = ["itinerary", "sections", sectionIndex, "blocks", blockIndex];

      const ops: Json0Op[] = [];
      if (args.note) {
        const o = buildNoteReplaceDelta(fields.text as QuillDelta | undefined, args.note);
        ops.push({ p: [...blockPath, "text"], t: "rich-text", o });
      }
      for (const [field, value] of [
        ["startTime", args.start_time],
        ["endTime", args.end_time],
      ] as const) {
        if (!value) continue;
        const op: Json0Op = { p: [...blockPath, field], oi: value };
        if (field in fields) op.od = fields[field] as string | null;
        ops.push(op);
      }
      await submit(ops);

      const updated = findBlockById(entry.snapshot, blockId)?.block;
      if (!updated) {
        throw new WanderlogError("Updated place could not be verified", "stale_target");
      }
      const record = updated as Record<string, unknown>;
      // Equality, not `includes`: an appended note still contains the new text.
      const noteText = (delta: unknown) => normalizeNote(deltaPlainText(delta as QuillDelta));
      if (
        (args.note && noteText(record.text) !== noteText(buildNoteDelta(args.note))) ||
        (args.start_time && record.startTime !== args.start_time) ||
        (args.end_time && record.endTime !== args.end_time)
      ) {
        throw new WanderlogError("Updated place fields could not be verified", "stale_target");
      }
      return {
        placeName,
        tripTitle: entry.snapshot.title,
        startTime: record.startTime as string | null | undefined,
        endTime: record.endTime as string | null | undefined,
      };
    });
    if ("response" in result && result.response) return result.response;

    const parts = [`Updated ${result.placeName} in "${result.tripTitle}".`];
    if (args.start_time || args.end_time) {
      const { startTime, endTime } = result;
      parts.push(
        `Time: ${startTime ? [startTime, endTime].filter(Boolean).join("–") : `until ${endTime}`}.`,
      );
      if (startTime && endTime && endTime <= startTime) {
        parts.push("That ends before it starts, so check both times.");
      }
    }
    if (args.note) {
      const preview = args.note.length > 60 ? `${args.note.slice(0, 57)}…` : args.note;
      parts.push(`Note: "${preview}"`);
    }
    return { content: [{ type: "text", text: parts.join(" ") }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
