import { WanderlogError } from "../errors.js";
import type {
  Block,
  FlightBlock,
  PlaceBlock,
  RentalCarBlock,
  Section,
  TransitBlock,
  TripPlan,
} from "../types.js";
import { isPlaceBlock, isRentalCarBlock, isTransitBlock } from "../types.js";
import { parseOrdinal } from "./place-ref.js";

export const BOOKING_KINDS = ["flight", "hotel", "transit", "rental_car"] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export type BookingMatch = {
  kind: BookingKind;
  sectionIndex: number;
  blockIndex: number;
  section: Section;
  block: Block;
  label: string;
  /** Sort key: the booking's first date. */
  date: string;
  searchText: string;
};

const KIND_WORDS: Record<BookingKind, string[]> = {
  flight: ["flight", "flights", "plane", "chuyen bay", "may bay"],
  hotel: ["hotel", "hotels", "lodging", "accommodation", "khach san"],
  transit: ["transit", "train", "bus", "ferry", "tau", "xe buyt", "pha"],
  rental_car: ["rental car", "car rental", "rental", "car", "thue xe", "xe thue"],
};
const TRANSIT_SUBTYPE_WORDS: Record<string, "train" | "bus" | "ferry"> = {
  train: "train",
  tau: "train",
  bus: "bus",
  "xe buyt": "bus",
  ferry: "ferry",
  pha: "ferry",
};
const FILLER = new Set(["the", "a", "my", "our", "booking", "reservation", "to", "from"]);

export function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[→>\-–—,/()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function bookingKindOf(section: Section, block: Block): BookingKind | null {
  if (block.type === "flight") return "flight";
  if (isTransitBlock(block)) return "transit";
  if (isRentalCarBlock(block)) return "rental_car";
  if (isPlaceBlock(block) && (section.type === "hotels" || block.hotel)) return "hotel";
  return null;
}

export function flightCode(block: FlightBlock): string {
  const iata = block.flightInfo?.airline?.iata ?? "";
  const number = block.flightInfo?.number ?? "";
  return `${iata}${number}`;
}

function describe(
  kind: BookingKind,
  block: Block,
): { label: string; date: string; search: string[] } {
  if (kind === "flight") {
    const f = block as FlightBlock;
    const from = f.depart?.airport?.iata ?? f.depart?.airport?.name ?? "?";
    const to = f.arrive?.airport?.iata ?? f.arrive?.airport?.name ?? "?";
    const date = f.depart?.date ?? "";
    const when = [date, f.depart?.time].filter(Boolean).join(" ");
    return {
      label: `flight ${flightCode(f)} ${from} → ${to}${when ? ` · ${when}` : ""}`,
      date,
      search: [
        flightCode(f),
        `${f.flightInfo?.airline?.iata ?? ""} ${f.flightInfo?.number ?? ""}`,
        f.flightInfo?.airline?.name ?? "",
        from,
        to,
        f.depart?.airport?.cityName ?? "",
        f.arrive?.airport?.cityName ?? "",
        date,
      ],
    };
  }
  if (kind === "hotel") {
    const h = block as PlaceBlock;
    const range = [h.hotel?.checkIn, h.hotel?.checkOut].filter(Boolean).join(" → ");
    return {
      label: `hotel ${h.place.name}${range ? ` · ${range}` : ""}`,
      date: h.hotel?.checkIn ?? "",
      search: [
        h.place.name,
        h.hotel?.checkIn ?? "",
        h.hotel?.checkOut ?? "",
        h.hotel?.confirmationNumber ?? "",
      ],
    };
  }
  if (kind === "transit") {
    const t = block as TransitBlock;
    const from = t.depart?.place?.name ?? "?";
    const to = t.arrive?.place?.name ?? "?";
    const date = t.depart?.date ?? "";
    const when = [date, t.depart?.time].filter(Boolean).join(" ");
    return {
      label: `${t.type} ${t.carrier ?? ""} ${from} → ${to}${when ? ` · ${when}` : ""}`.replace(
        /\s+/g,
        " ",
      ),
      date,
      search: [t.type, t.carrier ?? "", from, to, date, t.confirmationNumber ?? ""],
    };
  }
  const r = block as RentalCarBlock;
  const from = r.pickUp?.place?.name ?? "?";
  const to = r.dropOff?.place?.name ?? "?";
  const date = r.pickUp?.date ?? "";
  return {
    label: `rental car ${from} → ${to}${date ? ` · ${date}` : ""}`,
    date,
    search: ["rental car", from, to, date, r.confirmationNumber ?? ""],
  };
}

export function listBookings(trip: TripPlan, kind?: BookingKind): BookingMatch[] {
  const out: BookingMatch[] = [];
  trip.itinerary.sections.forEach((section, sectionIndex) => {
    section.blocks.forEach((block, blockIndex) => {
      const k = bookingKindOf(section, block);
      if (!k || (kind && k !== kind)) return;
      const d = describe(k, block);
      out.push({
        kind: k,
        sectionIndex,
        blockIndex,
        section,
        block,
        label: d.label,
        date: d.date,
        searchText: fold(d.search.join(" ")),
      });
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function stripKindWords(ref: string): {
  rest: string;
  kind?: BookingKind;
  transitType?: "train" | "bus" | "ferry";
} {
  let rest = ` ${ref} `;
  let kind: BookingKind | undefined;
  const transitType = Object.entries(TRANSIT_SUBTYPE_WORDS).find(([word]) =>
    rest.includes(` ${word} `),
  )?.[1];
  for (const k of BOOKING_KINDS) {
    for (const word of [...KIND_WORDS[k]].sort((a, b) => b.length - a.length)) {
      if (rest.includes(` ${word} `)) {
        kind ??= k;
        rest = rest.replace(` ${word} `, " ");
      }
    }
  }
  return { rest: rest.trim(), kind, transitType };
}

/**
 * Resolve "the flight", "VN601", "2nd hotel", "train to Ayutthaya" to one booking.
 * Every remaining word must appear in the booking's searchable text.
 */
export function resolveBookingRef(trip: TripPlan, ref: string, kind?: BookingKind): BookingMatch {
  const normalized = fold(ref);
  const ordinal = parseOrdinal(normalized);
  const body = ordinal ? ordinal.rest : normalized;
  const stripped = stripKindWords(body);
  const wantedKind = kind ?? stripped.kind;
  const words = stripped.rest.split(" ").filter((w) => w && !FILLER.has(w));
  // "the bus" must not resolve to the trip's only train.
  const pool = listBookings(trip, wantedKind).filter(
    (b) => !stripped.transitType || b.kind !== "transit" || b.block.type === stripped.transitType,
  );
  const compact = (s: string) => s.replace(/\s+/g, "");
  const candidates = pool.filter((b) =>
    words.every((w) => b.searchText.includes(w) || compact(b.searchText).includes(w)),
  );

  if (ordinal) {
    const index = ordinal.position === "last" ? candidates.length - 1 : ordinal.position - 1;
    const hit = candidates[index];
    if (hit) return hit;
  } else if (candidates.length === 1) {
    return candidates[0]!;
  }

  const kindLabel = wantedKind ? wantedKind.replace("_", " ") : "booking";
  if (candidates.length === 0) {
    const all = pool.map((b) => `  • ${b.label}`).join("\n") || "  (none)";
    throw new WanderlogError(
      `No ${kindLabel} matching "${ref}" in "${trip.title}". Existing:\n${all}`,
      "booking_not_found",
    );
  }
  const list = candidates.map((b, i) => `  ${i + 1}. ${b.label}`).join("\n");
  throw new WanderlogError(
    `"${ref}" matches ${candidates.length} ${kindLabel}s:\n${list}\nRetry with more detail (flight number, date, place) or an ordinal like "2nd ${kindLabel}".`,
    "booking_ambiguous",
  );
}
