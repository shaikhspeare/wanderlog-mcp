import type { Block, Section, TripPlan } from "../types.js";
import { isPlaceBlock, isTransitBlock } from "../types.js";
import { resolveDay } from "./day.js";

export type PlaceRefMatch = {
  sectionIndex: number;
  blockIndex: number;
  section: Section;
  block: Block;
};

export type PlaceRefResult =
  | { kind: "unique"; match: PlaceRefMatch }
  | { kind: "ambiguous"; candidates: PlaceRefMatch[] }
  | { kind: "none" };

const MAX_LISTED_CANDIDATES = 10;

const HOTEL_KEYWORDS = new Set(["the hotel", "hotel", "my hotel"]);
const FLIGHT_KEYWORDS = new Set(["the flight", "flight", "my flight"]);
const TRAIN_KEYWORDS = new Set(["the train", "train", "my train"]);
const FERRY_KEYWORDS = new Set(["the ferry", "ferry", "my ferry"]);
const BUS_KEYWORDS = new Set(["the bus", "bus", "my bus"]);
const RENTAL_CAR_KEYWORDS = new Set([
  "the rental car",
  "rental car",
  "the car",
  "my rental car",
  "my car",
]);

const WORD_ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

type ParsedOrdinal = { position: number | "last"; rest: string };

/**
 * Detects an ordinal prefix on a normalized ref. Returns the 1-based position
 * (or "last") and the remaining ref with the ordinal stripped. Handles:
 *   - numeric suffixes: "1st X", "2nd X", "3rd X", "4th X", ...
 *   - word ordinals: "first X", "second X", ..., "tenth X"
 *   - "last X"
 *
 * Returns null if no ordinal prefix is present.
 */
export function parseOrdinal(ref: string): ParsedOrdinal | null {
  if (ref.startsWith("last ")) {
    const rest = ref.slice(5).trim();
    if (rest) return { position: "last", rest };
  }

  const numMatch = /^(\d+)(?:st|nd|rd|th)\s+(.+)$/.exec(ref);
  if (numMatch) {
    const n = Number.parseInt(numMatch[1]!, 10);
    if (n >= 1) return { position: n, rest: numMatch[2]!.trim() };
  }

  const wordMatch = /^([a-z]+)\s+(.+)$/.exec(ref);
  if (wordMatch) {
    const word = wordMatch[1]!;
    const n = WORD_ORDINALS[word];
    if (n !== undefined) return { position: n, rest: wordMatch[2]!.trim() };
  }

  return null;
}

/**
 * Resolves a free-form natural-language reference to a block in a trip.
 *
 * Names can look like instructions: "Second Cup" is not "the 2nd cup", and "Burgers on the Beach"
 * names no day. So the whole reference is always tried as a name first, and only when nothing has
 * that name is it read as an instruction:
 *   1. "<thing> on <day>" keeps what is on that day. What follows the last "on" must be a day of
 *      the trip, otherwise it belongs to the name.
 *   2. "1st X", "2nd X", "last X", "third X" pick the N-th or last of the candidates for X.
 *
 * Several candidates are always reported as ambiguous, also for roles like "the hotel".
 *
 * Diacritics are not normalized: "Senso-ji" will not match "Sensō-ji".
 * Whitespace is collapsed and trimmed before matching.
 */
export function resolvePlaceRef(trip: TripPlan, ref: string): PlaceRefResult {
  const whole = findByName(trip, normalize(ref));
  if (whole.length > 0) return finalize(whole);

  const { name, date } = splitDay(trip, ref);
  const onDay = (found: PlaceRefMatch[]) =>
    date === undefined ? found : found.filter(({ section }) => section.date === date);
  const named = findByName(trip, name);
  if (named.length > 0) return finalize(onDay(named));

  const ordinal = parseOrdinal(name);
  if (!ordinal) return { kind: "none" };
  const candidates = onDay(findByName(trip, ordinal.rest));
  const index = ordinal.position === "last" ? candidates.length - 1 : ordinal.position - 1;
  const match = candidates[index];
  return match ? { kind: "unique", match } : { kind: "none" };
}

/**
 * One line per candidate of an ambiguous reference, each with a reference that leads to that one
 * alone. Those are tried out rather than composed: "1st Street Diner" can be the first of several
 * street diners, or a diner with that name.
 */
export function listCandidates(trip: TripPlan, ref: string, candidates: PlaceRefMatch[]): string {
  const lines = candidates.slice(0, MAX_LISTED_CANDIDATES).map((candidate, index) => {
    const { date, heading, type } = candidate.section;
    const where = date ? `day ${date}` : `"${heading || type}"`;
    const reference = findReferenceTo(trip, ref, candidate);
    const use = reference ? `: use "${reference}"` : "";
    return `  ${index + 1}. ${describeBlock(candidate.block)} — ${where}${use}`;
  });
  const hidden = candidates.length - lines.length;
  return [...lines, ...(hidden > 0 ? [`  and ${hidden} more`] : [])].join("\n");
}

function findReferenceTo(trip: TripPlan, ref: string, { block, section }: PlaceRefMatch) {
  const names = isPlaceBlock(block) ? [block.place.name] : [ref.replace(/^(the|my)\s/i, ""), ref];
  // A day stays right when another item is removed in the meantime, a number does not.
  const dated = section.date ? names.map((name) => `${name} on ${section.date}`) : [];
  const numbered = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"].flatMap(
    (nth) => [...dated, ...names].map((name) => `${nth} ${name}`),
  );
  return [...names, ...dated, ...numbered].find((option) => {
    const result = resolvePlaceRef(trip, option);
    return result.kind === "unique" && result.match.block === block;
  });
}

export function describeBlock(block: Block): string {
  if (isPlaceBlock(block)) return block.place.name;
  if (block.type === "flight") {
    const flightInfo = "flightInfo" in block ? block.flightInfo : undefined;
    const airline = flightInfo?.airline?.iata;
    const number = flightInfo?.number;
    return airline || number ? `${airline ?? ""}${number ?? ""} flight` : "flight";
  }
  if (isTransitBlock(block)) {
    return block.carrier ? `${block.carrier} ${block.type}` : block.type;
  }
  if (block.type === "rentalCar") return "rental car";
  return `${block.type} block`;
}

/** Exact name first, then a role such as "the hotel", then part of a name. */
function findByName(trip: TripPlan, ref: string): PlaceRefMatch[] {
  if (!ref) return [];
  const exact = matchPlaceName(trip, ref, "exact");
  if (exact.length > 0) return exact;
  const roles = matchRoleKeyword(trip, ref);
  if (roles.length > 0) return roles;
  return matchPlaceName(trip, ref, "substring");
}

function matchRoleKeyword(trip: TripPlan, ref: string): PlaceRefMatch[] {
  if (HOTEL_KEYWORDS.has(ref)) {
    return blocksOfSectionType(trip, (s) => s.type === "hotels");
  }
  if (FLIGHT_KEYWORDS.has(ref)) {
    return blocksOfSectionType(trip, (s) => s.type === "flights");
  }
  if (TRAIN_KEYWORDS.has(ref)) {
    return blocksOfSectionType(
      trip,
      (s) => s.type === "transit",
      (b) => b.type === "train",
    );
  }
  if (FERRY_KEYWORDS.has(ref)) {
    return blocksOfSectionType(
      trip,
      (s) => s.type === "transit",
      (b) => b.type === "ferry",
    );
  }
  if (BUS_KEYWORDS.has(ref)) {
    return blocksOfSectionType(
      trip,
      (s) => s.type === "transit",
      (b) => b.type === "bus",
    );
  }
  if (RENTAL_CAR_KEYWORDS.has(ref)) {
    return blocksOfSectionType(trip, (s) => s.type === "rentalCars");
  }
  return [];
}

function blocksOfSectionType(
  trip: TripPlan,
  sectionPredicate: (s: Section) => boolean,
  blockPredicate?: (b: Block) => boolean,
): PlaceRefMatch[] {
  const matches: PlaceRefMatch[] = [];
  const sections = trip.itinerary.sections;
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    const section = sections[sectionIndex]!;
    if (!sectionPredicate(section)) continue;
    for (let blockIndex = 0; blockIndex < section.blocks.length; blockIndex++) {
      const block = section.blocks[blockIndex]!;
      if (block.type === "note" || block.type === "checklist") continue;
      if (blockPredicate && !blockPredicate(block)) continue;
      matches.push({ sectionIndex, blockIndex, section, block });
    }
  }
  return matches;
}

function matchPlaceName(trip: TripPlan, ref: string, mode: "exact" | "substring"): PlaceRefMatch[] {
  // "1st bar" is not part of "21st Bar", nor "last bar" of "Blast Bar".
  const isPartOf = parseOrdinal(ref)
    ? (name: string) => spacedWords(name).includes(spacedWords(ref))
    : (name: string) => name.includes(ref);
  const matches: PlaceRefMatch[] = [];
  const sections = trip.itinerary.sections;
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    const section = sections[sectionIndex]!;
    for (let blockIndex = 0; blockIndex < section.blocks.length; blockIndex++) {
      const block = section.blocks[blockIndex]!;
      if (!isPlaceBlock(block)) continue;
      const name = normalize(block.place.name ?? "");
      if (!name) continue;
      const hit = mode === "exact" ? name === ref : isPartOf(name);
      if (hit) {
        matches.push({ sectionIndex, blockIndex, section, block });
      }
    }
  }
  return matches;
}

function spacedWords(text: string): string {
  return ` ${text.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;
}

function splitDay(trip: TripPlan, ref: string): { name: string; date?: string | null } {
  // The day is read before normalizing, which would turn "2026-05-04" into "2026 05 04".
  const [, name, on] = /^(.+)\son\s(.+)$/is.exec(ref.trim()) ?? [];
  const day = name && on ? tryResolveDay(trip, on.trim()) : null;
  return day ? { name: normalize(name!), date: day.date } : { name: normalize(ref) };
}

function tryResolveDay(trip: TripPlan, ref: string): Section | null {
  try {
    return resolveDay(trip, ref);
  } catch {
    return null;
  }
}

function finalize(candidates: PlaceRefMatch[]): PlaceRefResult {
  if (candidates.length === 0) return { kind: "none" };
  if (candidates.length === 1) return { kind: "unique", match: candidates[0]! };
  return { kind: "ambiguous", candidates };
}

function normalize(s: string): string {
  // Collapse runs of whitespace and punctuation dashes (hyphens, en/em-dashes)
  // so "Roppongi Hills - Tokyo City View" matches "Roppongi Hills Tokyo City View".
  return s
    .replace(/[\s\-–—]+/g, " ")
    .trim()
    .toLowerCase();
}
