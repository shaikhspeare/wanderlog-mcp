import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError, WanderlogNotFoundError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import { describeFlight, parseFlightCode, resolveFlightRef } from "../resolvers/flight-ref.js";
import { parseOrdinal, type PlaceRefMatch, resolvePlaceRef } from "../resolvers/place-ref.js";
import { type Block, isFlightBlock, isPlaceBlock } from "../types.js";
import { submitOp } from "./shared.js";

export const removePlaceInputSchema = {
  trip_key: z.string().min(1).describe("The trip to remove from."),
  place_ref: z
    .string()
    .min(1)
    .describe(
      "Natural-language reference to the place you want to remove. Examples: 'Queenstown Gardens', 'the hotel', 'the sushi place on day 3'. Flights can be named by flight code ('UA 3555', 'UA3555') or route ('EWR-YYZ'), optionally with a departure date ('UA3555 on 2027-01-28'). Role keywords ('the flight', 'the hotel', 'the train') only match when the trip has exactly one such block; otherwise the tool lists the candidates and changes nothing. Supports ordinal prefixes for duplicates: '1st Queenstown Gardens', 'second Queenstown Gardens', 'last Queenstown Gardens'. Supports day filters via ' on ': 'Queenstown Gardens on May 4'. Ordinals and day filters can be combined: '2nd Queenstown Gardens on May 4'.",
    ),
};

export const removePlaceDescription = `
Removes a place (or flight, train, hotel — any block) from a Wanderlog trip based on a
natural-language reference.

Supported reference forms:
  - Exact or partial name: "Queenstown Gardens", "Gardens"
  - Flight code or route: "UA 3555", "UA3555", "EWR-YYZ", "EWR to YYZ"
  - Flight ordinals (departure order) and dates: "2nd flight", "UA3555 on 2027-01-28"
  - Role keywords: "the hotel", "the flight", "the train" — only when the trip has
    exactly one such block; with several, the tool returns them as candidates instead
    of guessing
  - Day filter: "Queenstown Gardens on May 4" or "... on day 3"
  - Ordinal prefix (for duplicates): "1st Queenstown Gardens", "second X", "last X"
  - Combined: "2nd Queenstown Gardens on May 4"

If the reference is ambiguous (multiple places or flights match), the tool returns a numbered
list of candidates and does NOT make any change. Re-call with an ordinal prefix ("1st X",
"2nd flight"), a flight code, or a more specific filter to pick the one you want.
`.trim();

type Args = {
  trip_key: string;
  place_ref: string;
};

export async function removePlace(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const result = await submitOp(ctx, args.trip_key, async (entry, submit) => {
      const trip = entry.snapshot;
      const flight = looksLikeFlightRef(args.place_ref)
        ? resolveFlightRef(trip, args.place_ref)
        : ({ kind: "none" } as const);
      if (flight.kind === "ambiguous") {
        const lines = flight.candidates
          .map((candidate, index) => `  ${index + 1}. ${describeFlight(candidate.block)}`)
          .join("\n");
        const retryHint = `Call this tool again with a flight code or an ordinal (counted in departure order) to pick one, e.g. place_ref: "${flightCode(flight.candidates[0]!.block)}" or "2nd flight".`;
        return {
          response: {
            content: [
              {
                type: "text" as const,
                text: `"${args.place_ref}" matches ${flight.candidates.length} flights:\n${lines}\n\n${retryHint}`,
              },
            ],
            isError: true,
          },
        };
      }
      const target =
        flight.kind === "unique" ? flight.match : resolvePlaceRefOrPrompt(trip, args.place_ref);
      if ("response" in target) return target;
      const { sectionIndex, blockIndex, block, section } = target;
      const blockId = block.id;
      const ops: Json0Op[] = [
        {
          p: ["itinerary", "sections", sectionIndex, "blocks", blockIndex],
          ld: block,
        },
      ];
      await submit(ops);
      const remains = entry.snapshot.itinerary.sections.some((candidateSection) =>
        candidateSection.blocks.some((candidate) => candidate.id === blockId),
      );
      if (remains) throw new WanderlogError("Removed block is still present", "stale_target");
      return {
        removedName: blockLabel(block),
        location: formatLocation(section),
        tripTitle: trip.title,
      };
    });
    if ("response" in result) return result.response;
    const text = `Removed ${result.removedName} from ${result.location} in "${result.tripTitle}".`;
    return { content: [{ type: "text", text }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}

function formatLocation(section: {
  heading?: string;
  type?: string;
  mode?: string;
  date?: string | null;
}): string {
  if (section.mode === "dayPlan" && section.date) {
    return `day ${section.date}`;
  }
  if (section.heading) return `"${section.heading}"`;
  return `"${section.type ?? "section"}"`;
}

function ordinalLabel(n: number): string {
  const suffix = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${suffix[(v - 20) % 10] ?? suffix[v] ?? suffix[0]}`;
}

type ToolResponse = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function resolvePlaceRefOrPrompt(
  trip: Parameters<typeof resolvePlaceRef>[0],
  placeRef: string,
): PlaceRefMatch | { response: ToolResponse } {
  const resolved = resolvePlaceRef(trip, placeRef);
  if (resolved.kind === "none") {
    throw new WanderlogNotFoundError("Place", placeRef);
  }
  if (resolved.kind === "unique") return resolved.match;
  const lines = resolved.candidates
    .slice(0, 10)
    .map(
      (candidate, index) =>
        `  ${index + 1}. ${blockLabel(candidate.block)} — ${formatLocation(candidate.section)} (${ordinalLabel(index + 1)})`,
    )
    .join("\n");
  const first = resolved.candidates[0]!.block;
  // Non-place candidates come from role keywords ("the train"), which accept ordinals directly.
  const pickBy = isPlaceBlock(first) ? first.place.name : placeRef.trim();
  const retryHint = `Call this tool again with an ordinal to pick one, e.g. place_ref: "1st ${pickBy}" or "last ${pickBy}". You can also combine with a day filter, e.g. "2nd ${pickBy} on day 2".`;
  return {
    response: {
      content: [
        {
          type: "text",
          text: `"${placeRef}" matches ${resolved.candidates.length} places:\n${lines}\n\n${retryHint}`,
        },
      ],
      isError: true,
    },
  };
}

const FLIGHT_ROLE_REF = /^(?:the |my )?flights?$/;
const ROUTE_REF = /^[a-z]{3}\s*(?:-|–|—|→|->|>|to)\s*[a-z]{3}$/;

/**
 * Flight blocks have no place name, so codes and routes never match via
 * resolvePlaceRef. A bare number only counts with a "flight" prefix so a
 * place named "21" is still resolved by name.
 */
function looksLikeFlightRef(ref: string): boolean {
  const normalized = ref.replace(/\s+/g, " ").trim().toLowerCase();
  const body = parseOrdinal(normalized)?.rest ?? normalized;
  const onIndex = body.indexOf(" on ");
  const left = onIndex >= 0 ? body.slice(0, onIndex).trim() : body;
  if (FLIGHT_ROLE_REF.test(left) || ROUTE_REF.test(left)) return true;
  if (/^flight\s+\S/.test(left)) return parseFlightCode(left.slice(7)) !== null;
  return parseFlightCode(left)?.airline !== undefined;
}

function flightCode(block: Parameters<typeof describeFlight>[0]): string {
  const airline = block.flightInfo?.airline?.iata ?? "";
  const number = block.flightInfo?.number;
  return number != null ? `${airline} ${number}`.trim() : describeFlight(block);
}

function blockLabel(block: Block): string {
  if (isPlaceBlock(block)) return block.place.name;
  if (isFlightBlock(block)) return describeFlight(block);
  return `${block.type} block`;
}
