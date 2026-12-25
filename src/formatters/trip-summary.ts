import { tripForwardingEmail } from "../forwarding-email.js";
import { deltaToMarkdown } from "../rich-text.js";
import type {
  Block,
  ChecklistBlock,
  FlightBlock,
  NoteBlock,
  PlaceBlock,
  RentalCarBlock,
  Section,
  TransitBlock,
  TripPlan,
  TripPlanSummary,
  UnknownBlock,
} from "../types.js";

export type ResponseFormat = "concise" | "detailed";

export function formatTripList(trips: TripPlanSummary[], format: ResponseFormat): string {
  if (trips.length === 0) return "No trips found in this account.";

  if (format === "concise") {
    return trips
      .map((t) => {
        const dates = t.startDate && t.endDate ? ` · ${t.startDate} → ${t.endDate}` : "";
        const places = t.placeCount != null ? ` · ${t.placeCount} places` : "";
        return `• ${t.title}${dates}${places} [key: ${t.key}]`;
      })
      .join("\n");
  }

  return trips
    .map((t) => {
      const lines = [
        `Title:    ${t.title}`,
        `Key:      ${t.key}`,
        `ID:       ${t.id}`,
        `Dates:    ${t.startDate ?? "?"} → ${t.endDate ?? "?"}`,
        `Places:   ${t.placeCount ?? 0}`,
        `Email:    ${tripForwardingEmail(t.id)}`,
      ];
      if (t.user) lines.push(`Owner:    ${t.user.username}`);
      if (t.editedAt) lines.push(`Edited:   ${t.editedAt}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export function formatTrip(trip: TripPlan, format: ResponseFormat, dayFilter?: Section): string {
  if (dayFilter) return formatDay(trip, dayFilter, format);

  const parts: string[] = [formatTripHeader(trip, format)];

  for (const section of trip.itinerary.sections) {
    const rendered = renderSection(section, format);
    if (rendered) parts.push("", rendered);
  }

  return parts.join("\n");
}

function renderSection(section: Section, format: ResponseFormat): string | null {
  if (section.mode === "dayPlan" && section.date) {
    return renderDaySection(section, format);
  }

  const sectionText = section.text ? trimNote(deltaToMarkdown(section.text)) : "";
  const blockLines = (section.blocks ?? [])
    .map((b) => formatBlockLine(b, format))
    .filter(Boolean) as string[];

  const icon = sectionIcon(section);
  const heading = section.heading?.trim() || sectionDefaultHeading(section);

  // Empty user-created lists must stay visible so the agent can discover and target them.
  if (!sectionText && blockLines.length === 0) {
    const isNamedPlaceList =
      section.type === "normal" && section.mode === "placeList" && !!section.heading?.trim();
    return isNamedPlaceList ? `${icon} ${heading}\n  (empty list)` : null;
  }

  const parts = [`${icon} ${heading}`];
  if (sectionText) parts.push(sectionText);
  if (blockLines.length > 0) {
    parts.push(blockLines.map((l) => `  • ${l}`).join("\n"));
  }
  return parts.join("\n");
}

function renderDaySection(section: Section, format: ResponseFormat): string {
  const label = formatDayLabel(section);
  if (section.blocks.length === 0) {
    return `📅 ${label}\n  (no plans)`;
  }
  const lines = section.blocks.map((b) => formatBlockLine(b, format)).filter(Boolean) as string[];
  return `📅 ${label}\n${lines.map((l) => `  • ${l}`).join("\n")}`;
}

function sectionIcon(section: Section): string {
  switch (section.type) {
    case "hotels":
      return "🏨";
    case "flights":
      return "✈";
    case "transit":
      return "🚆";
    case "rentalCars":
      return "🚗";
    case "textOnly":
      return "📝";
    default:
      return "📌";
  }
}

function sectionDefaultHeading(section: Section): string {
  switch (section.type) {
    case "hotels":
      return "Hotels";
    case "flights":
      return "Flights";
    case "transit":
      return "Transit";
    case "rentalCars":
      return "Rental cars";
    default:
      return "Places";
  }
}

function formatTripHeader(trip: TripPlan, format: ResponseFormat): string {
  const dates = `${trip.startDate} → ${trip.endDate}`;
  const base = `${trip.title} · ${dates} · ${trip.days} days · ${trip.placeCount} places`;
  if (format === "concise") return base;

  const extras: string[] = [
    base,
    `Key: ${trip.key}`,
    `ID: ${trip.id}`,
    `Privacy: ${trip.privacy}`,
    `Forwarding email: ${tripForwardingEmail(trip.id)}`,
  ];
  const contributorNames = trip.contributors?.map((c) => c.username).join(", ");
  if (contributorNames) extras.push(`Contributors: ${contributorNames}`);
  return extras.join("\n");
}

function formatDay(trip: TripPlan, section: Section, format: ResponseFormat): string {
  const label = formatDayLabel(section);
  const header = `${trip.title} — ${label}`;
  if (section.blocks.length === 0) {
    return `${header}\n(no plans for this day yet)`;
  }
  const lines = section.blocks.map((b) => formatBlockLine(b, format)).filter(Boolean) as string[];
  return `${header}\n${lines.map((l) => `• ${l}`).join("\n")}`;
}

/**
 * Renders any block as a single line. Never throws on unknown shapes —
 * falls back to a best-effort description.
 */
export function formatBlockLine(block: Block, format: ResponseFormat): string | null {
  try {
    switch (block.type) {
      case "place":
        return formatPlaceBlock(block as PlaceBlock, format);
      case "note":
        return formatNoteBlock(block as NoteBlock, format);
      case "checklist":
        return formatChecklistBlock(block as ChecklistBlock, format);
      case "flight":
        return formatFlightBlock(block as FlightBlock, format);
      case "train":
      case "ferry":
      case "bus":
        return formatTransitBlock(block as TransitBlock, format);
      case "rentalCar":
        return formatRentalCarBlock(block as RentalCarBlock, format);
      default:
        return formatUnknownBlock(block as UnknownBlock);
    }
  } catch {
    return `${block.type ?? "block"} (malformed)`;
  }
}

function formatPlaceBlock(block: PlaceBlock, format: ResponseFormat): string | null {
  const p = block.place;
  if (!p?.name) return null;

  const time = block.startTime
    ? `${formatTime(block.startTime)}${block.endTime ? `–${formatTime(block.endTime)}` : ""} `
    : "";

  const noteMarkdown = trimNote(deltaToMarkdown(block.text));
  const inlineNote = noteMarkdown.replace(/\s+/g, " ").trim();
  const hasNote = inlineNote.length > 0;

  if (format === "concise") {
    const rating = p.rating ? ` ★${p.rating}` : "";
    const hotel = block.hotel?.checkIn
      ? ` (check-in ${block.hotel.checkIn}, out ${block.hotel.checkOut})`
      : "";
    const note = hasNote
      ? `\n    📝 ${inlineNote.length > 120 ? `${inlineNote.slice(0, 117)}…` : inlineNote}`
      : "";
    return `${time}${p.name}${rating}${hotel}${note}`;
  }

  const parts = [`${time}${p.name}`];
  if (p.rating) parts.push(`★${p.rating} (${p.user_ratings_total ?? 0} reviews)`);
  if (p.types?.length) parts.push(`[${p.types.slice(0, 3).join(", ")}]`);
  if (p.formatted_address) parts.push(p.formatted_address);
  if (p.international_phone_number) parts.push(p.international_phone_number);
  if (block.hotel?.checkIn)
    parts.push(`check-in ${block.hotel.checkIn} → check-out ${block.hotel.checkOut}`);
  if (block.hotel?.confirmationNumber) parts.push(`conf. ${block.hotel.confirmationNumber}`);
  if (hasNote) {
    parts.push(`📝 ${indentLines(noteMarkdown)}`);
  }
  return parts.join(" · ");
}

function formatNoteBlock(block: NoteBlock, format: ResponseFormat): string | null {
  const text = trimNote(deltaToMarkdown(block.text));
  if (!text) return null;
  if (format === "concise") {
    const oneLine = text.replace(/\s+/g, " ");
    const truncated = oneLine.length > 200 ? `${oneLine.slice(0, 197)}…` : oneLine;
    return `📝 ${truncated}`;
  }
  return `📝 ${indentLines(text)}`;
}

/** Trims a note without eating the indentation of a nested first list item. */
function trimNote(text: string): string {
  return text.replace(/^\s*\n/, "").trimEnd();
}

/**
 * Detailed output keeps a note's line breaks so it can be edited and written
 * back without collapsing its layout.
 */
function indentLines(text: string): string {
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n/g, "\n      ");
}

function formatChecklistBlock(block: ChecklistBlock, format: ResponseFormat): string | null {
  const items = block.items ?? [];
  if (items.length === 0 && !block.title) return null;

  const titlePrefix = block.title ? `${block.title}: ` : "";

  if (format === "concise") {
    const checked = items.filter((i) => i.checked).length;
    const itemPreviews = items.slice(0, 5).map((i) => {
      const mark = i.checked ? "[x]" : "[ ]";
      const text = deltaToMarkdown(i.text).replace(/\s+/g, " ").trim();
      return `${mark} ${text || "(empty)"}`;
    });
    const suffix = items.length > 5 ? ` (+${items.length - 5} more)` : "";
    const progress = items.length > 0 ? ` [${checked}/${items.length}]` : "";
    return `☑ ${titlePrefix}${itemPreviews.join(", ")}${suffix}${progress}`;
  }

  const lines = items.map((i) => {
    const mark = i.checked ? "[x]" : "[ ]";
    const text = deltaToMarkdown(i.text).replace(/\s+/g, " ").trim();
    return `  ${mark} ${text || "(empty)"}`;
  });
  const checked = items.filter((i) => i.checked).length;
  const progress = items.length > 0 ? ` [${checked}/${items.length}]` : "";
  return `☑ ${titlePrefix}${progress}\n${lines.join("\n")}`;
}

function formatFlightBlock(block: FlightBlock, format: ResponseFormat): string {
  const airline = block.flightInfo?.airline?.iata ?? block.flightInfo?.airline?.name ?? "";
  const number = block.flightInfo?.number != null ? `${block.flightInfo.number}` : "";
  const flightLabel = [airline, number].filter(Boolean).join(" ").trim() || "Flight";

  const from = formatAirport(block.depart);
  const to = formatAirport(block.arrive);
  const departDate = block.depart?.date ?? "";
  const departTime = block.depart?.time ? ` ${block.depart.time}` : "";
  const note = deltaToMarkdown(block.text).replace(/\s+/g, " ").trim();

  if (format === "concise") {
    const noteLine = note ? `\n    📝 ${note.length > 120 ? `${note.slice(0, 117)}…` : note}` : "";
    return `✈ ${flightLabel} · ${from} → ${to}${departDate ? ` · ${departDate}${departTime}` : ""}${noteLine}`;
  }
  const parts = [
    `✈ ${flightLabel}`,
    `${from} → ${to}`,
    `${departDate}${departTime} → ${block.arrive?.date ?? ""}${block.arrive?.time ? ` ${block.arrive.time}` : ""}`,
  ];
  if (block.confirmationNumber) parts.push(`conf. ${block.confirmationNumber}`);
  if (block.travelerNames?.length) parts.push(`pax: ${block.travelerNames.join(", ")}`);
  if (note) parts.push(`📝 ${note}`);
  return parts.join(" · ");
}

const TRANSIT_ICON: Record<string, string> = { train: "🚆", ferry: "⛴", bus: "🚌" };

function formatTransitBlock(block: TransitBlock, format: ResponseFormat): string {
  const icon = TRANSIT_ICON[block.type] ?? "🚆";
  const carrier = block.carrier ?? block.type;
  const from = block.depart?.place?.name ?? "?";
  const to = block.arrive?.place?.name ?? "?";
  const departDate = block.depart?.date ?? "";
  const departTime = block.depart?.time ? ` ${block.depart.time}` : "";
  const note = deltaToMarkdown(block.text).replace(/\s+/g, " ").trim();

  if (format === "concise") {
    const noteLine = note ? `\n    📝 ${note.length > 120 ? `${note.slice(0, 117)}…` : note}` : "";
    return `${icon} ${carrier} · ${from} → ${to}${departDate ? ` · ${departDate}${departTime}` : ""}${noteLine}`;
  }
  const parts = [
    `${icon} ${carrier}`,
    `${from} → ${to}`,
    `${departDate}${departTime} → ${block.arrive?.date ?? ""}${block.arrive?.time ? ` ${block.arrive.time}` : ""}`,
  ];
  if (block.confirmationNumber) parts.push(`conf. ${block.confirmationNumber}`);
  if (block.travelerNames?.length) parts.push(`pax: ${block.travelerNames.join(", ")}`);
  if (note) parts.push(`📝 ${note}`);
  return parts.join(" · ");
}

function formatRentalCarBlock(block: RentalCarBlock, format: ResponseFormat): string {
  const pickPlace = block.pickUp?.place?.name ?? "?";
  const dropPlace = block.dropOff?.place?.name ?? "?";
  const pick =
    `${block.pickUp?.date ?? ""}${block.pickUp?.time ? ` ${block.pickUp.time}` : ""}`.trim();
  const drop =
    `${block.dropOff?.date ?? ""}${block.dropOff?.time ? ` ${block.dropOff.time}` : ""}`.trim();

  if (format === "concise") {
    return `🚗 ${pickPlace} → ${dropPlace}${pick ? ` · ${pick} → ${drop}` : ""}`;
  }
  const parts = [
    `🚗 pick-up ${pickPlace}${pick ? ` ${pick}` : ""}`,
    `drop-off ${dropPlace}${drop ? ` ${drop}` : ""}`,
  ];
  if (block.confirmationNumber) parts.push(`conf. ${block.confirmationNumber}`);
  if (block.travelerNames?.length) parts.push(`pax: ${block.travelerNames.join(", ")}`);
  return parts.join(" · ");
}

function formatUnknownBlock(block: UnknownBlock): string {
  return `${block.type ?? "block"} (unsupported block type)`;
}

function formatAirport(endpoint: FlightBlock["depart"]): string {
  const iata = endpoint?.airport?.iata;
  const name = endpoint?.airport?.cityName ?? endpoint?.airport?.name ?? "?";
  return iata ? `${name} (${iata})` : name;
}

function formatTime(iso: string): string {
  // ISO times like "2025-11-13T09:00:00Z" or "09:00" — keep it tolerant.
  const match = /(\d{2}:\d{2})/.exec(iso);
  return match ? match[1]! : iso;
}

function formatDayLabel(section: Section): string {
  if (!section.date) return "Day";
  const date = new Date(`${section.date}T00:00:00Z`);
  const weekday = date.toLocaleDateString("en-US", {
    weekday: "short",
    timeZone: "UTC",
  });
  const monthDay = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return section.heading?.trim()
    ? `${weekday} ${monthDay} — ${section.heading.trim()}`
    : `${weekday} ${monthDay}`;
}
