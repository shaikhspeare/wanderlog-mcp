import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError } from "../errors.js";
import type { Section, TripPlan } from "../types.js";
import { findPlacesToVisitSection } from "./shared.js";

export const listSectionsInputSchema = {
  trip_key: z.string().min(1).describe("The trip key from wanderlog_list_trips."),
};

export const listSectionsDescription = `
Lists every section of a Wanderlog trip in order: "Places to visit", the user's custom lists
(e.g. "Museums", "Food & Drink", "Day Trips"), itinerary days, and reservation sections such as hotels.
Each line gives the section's name, its type (places_to_visit, custom_list, day, hotels,
flights, transit, rental_cars) and how many items it holds.

Call this before adding or moving places when the trip may have a custom list that fits, so
you can pass that list as "section" to wanderlog_add_place / wanderlog_add_note /
wanderlog_add_checklist or as "target_section" to wanderlog_move_place instead of dumping
everything into "Places to visit". Read-only.
`.trim();

export type SectionKind =
  "places_to_visit" | "custom_list" | "day" | "hotels" | "flights" | "transit" | "rental_cars";

const PLURALS: Record<string, string> = { bus: "buses", ferry: "ferries" };

export function sectionKind(trip: TripPlan, index: number): SectionKind {
  const section = trip.itinerary.sections[index]!;
  if (section.mode === "dayPlan") return "day";
  switch (section.type) {
    case "hotels":
      return "hotels";
    case "flights":
      return "flights";
    case "transit":
      return "transit";
    case "rentalCars":
      return "rental_cars";
  }
  return findPlacesToVisitSection(trip)?.index === index ? "places_to_visit" : "custom_list";
}

function itemSummary(section: Section, kind: SectionKind): string {
  if (section.blocks.length === 0) return "empty";
  const counts = new Map<string, number>();
  for (const block of section.blocks) {
    const label = block.type === "place" && kind === "hotels" ? "hotel" : block.type;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts]
    .map(([label, n]) => `${n} ${n === 1 ? label : (PLURALS[label] ?? `${label}s`)}`)
    .join(", ");
}

export function formatSections(trip: TripPlan): string {
  let dayNumber = 0;
  const lines = trip.itinerary.sections.map((section, index) => {
    const kind = sectionKind(trip, index);
    let name: string;
    if (kind === "day") {
      dayNumber += 1;
      const heading = section.heading.trim();
      name = `Day ${dayNumber} (${section.date ?? "undated"})${heading ? ` — ${heading}` : ""}`;
    } else if (kind === "places_to_visit") {
      name = "Places to visit";
    } else {
      name = section.heading.trim() || (kind === "custom_list" ? "(untitled list)" : kind);
    }
    return `  ${name} · ${kind} · ${itemSummary(section, kind)}`;
  });
  return `Sections in "${trip.title}" (${lines.length}):\n${lines.join("\n")}`;
}

export async function listSections(
  ctx: AppContext,
  args: { trip_key: string },
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    return { content: [{ type: "text", text: formatSections(trip) }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
