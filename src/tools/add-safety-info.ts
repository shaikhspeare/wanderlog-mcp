import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import {
  countrySlug,
  type EmergencyInfo,
  getEmergencyInfo,
} from "../transport/emergency-numbers.js";
import { deltaPlainText } from "../rich-text.js";
import {
  type Block,
  type Geo,
  isPlaceBlock,
  type NoteBlock,
  type PlaceBlock,
  type TripPlan,
} from "../types.js";
import {
  buildNoteBlock,
  buildSectionObject,
  isCustomSection,
  requireUserId,
  submitOp,
  today,
} from "./shared.js";

const LIST_HEADING = "🆘 Emergency & help";

export const addSafetyInfoInputSchema = {
  trip_key: z.string().min(1).describe("The trip to add safety information to."),
};

export const addSafetyInfoDescription = `
Adds the official police, ambulance and fire numbers for every country in a trip, in a list called
"${LIST_HEADING}". They are quoted word for word from the UK government's travel advice, with the
link and the dates the page was reviewed and read.

Call it for every trip you plan, once the destination and the places to stay are in. The reply
then says what else to look up near each stay: a hospital with an emergency room, a clinic, the
police station and the embassy. Never write an emergency number from memory, here or in any note.

Safe to call again: a country that is already in the list is left as it is, and nothing the user
wrote is changed. An existing list with "emergency" in its name is used instead of a new one.
`.trim();

type Args = { trip_key: string };

function findStays(trip: TripPlan): PlaceBlock[] {
  return trip.itinerary.sections.flatMap((section) =>
    section.blocks.filter(
      (block): block is PlaceBlock =>
        isPlaceBlock(block) && (section.type === "hotels" || !!block.hotel?.checkIn),
    ),
  );
}

/** Regions that Wanderlog gives as the country of the islands in them. */
const REGIONS = new Set(["Caribbean", "Mariana Islands"]);

/** The country, or the territory with numbers of its own: Hong Kong's are not those of China. */
function countryOf({ name, stateName, countryName, subcategory }: Geo): string | null | undefined {
  if (subcategory === "country") return name;
  if (countryName === "China") {
    return [name, stateName].find((part) => part === "Hong Kong" || part === "Macau") ?? "China";
  }
  if (countryName && !REGIONS.has(countryName)) return countryName;
  return stateName && !REGIONS.has(stateName) ? stateName : name;
}

/** Country names keyed by their page, so "Czechia" and "Czech Republic" count once. */
function findCountries(trip: TripPlan, geos: Geo[]): Map<string, string> {
  const places = trip.itinerary.sections.flatMap(({ blocks }) => blocks.filter(isPlaceBlock));
  const names = [
    ...geos.map(countryOf),
    ...places.map(
      ({ place }) =>
        place.address_components?.find((part) => part.types.includes("country"))?.long_name,
    ),
  ];
  const countries = new Map<string, string>();
  for (const name of names) {
    if (name && !countries.has(countrySlug(name))) countries.set(countrySlug(name), name);
  }
  return countries;
}

async function lookUp(
  country: string,
): Promise<{ country: string; info: EmergencyInfo } | { problem: string }> {
  try {
    const info = await getEmergencyInfo(country);
    return info
      ? { country, info }
      : { problem: `${country}: no emergency numbers found for this name on GOV.UK.` };
  } catch (err) {
    return { problem: `${country}: the numbers could not be read. ${(err as Error).message}` };
  }
}

function noteText(country: string, { lines, url, reviewed, read }: EmergencyInfo): string {
  return [
    `**Emergency numbers: ${country}**`,
    ...lines,
    `Source: ${url}`,
    `Page reviewed ${reviewed}, read ${read ?? today()}.`,
  ].join("\n");
}

function nextSteps(stays: PlaceBlock[], heading: string): string {
  const names = [...new Set(stays.map(({ place }) => place.name))];
  const where =
    names.length > 0
      ? `near each place they stay (${names.join(" and ")})`
      : "near where they will sleep (no place to stay is in the trip yet)";
  return `
Next, add what this list does not have yet, with wanderlog_add_place and section "${heading}", ${where}:
  1. the nearest hospital with an emergency room that is open 24 hours
  2. the nearest clinic or pharmacy, for small things
  3. the nearest police station
  4. the embassy or consulate for the passport they travel on (ask if you do not know it)
Take each phone number from the hospital's, police's or embassy's own site or another official page,
and put that link and today's date in the note. Check each address: the place search matches names,
it does not look for the nearest one. Also compare the ambulance number above with the country's own
health ministry or emergency service: foreign lists are sometimes wrong. If they differ, tell the
user and put both in the list, with their sources. If you cannot confirm a number, leave it out and
tell the user.`.trim();
}

export async function addSafetyInfo(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    const userId = requireUserId(ctx);
    const { snapshot, geos } = await ctx.tripCache.getEntry(args.trip_key);
    const stays = findStays(snapshot);
    const countries = [...findCountries(snapshot, geos ?? []).values()];
    if (countries.length === 0) {
      throw new WanderlogError(
        `Could not tell which country "${snapshot.title}" is in, so nothing was added.`,
        "no_country",
        "Add a place to stay with wanderlog_add_hotel first, then call this again.",
      );
    }

    const answers = await Promise.all(countries.map(lookUp));
    const found = answers.flatMap((answer) => ("info" in answer ? [answer] : []));
    const problems = answers.flatMap((answer) => ("problem" in answer ? [answer.problem] : []));
    if (problems.length > 0) {
      problems.push(
        "Do not fill in these numbers from memory. Take them from the country's own government or police site, or leave them out and tell the user.",
      );
    }
    if (found.length === 0) {
      throw new WanderlogError(
        `Nothing was added to "${snapshot.title}".\n${problems.join("\n")}`,
        "no_emergency_numbers",
      );
    }

    const { added, changed, heading } = await submitOp(
      ctx,
      args.trip_key,
      async (entry, submit) => {
        const { sections } = entry.snapshot.itinerary;
        const index = sections.findIndex(
          (section, i) =>
            isCustomSection(entry.snapshot, i) && /\bemergency\b/i.test(section.heading),
        );
        const existing = index < 0 ? [] : sections[index]!.blocks;
        const saved = existing.map((block) => deltaPlainText((block as Partial<NoteBlock>).text));
        const noteOf = ({ country, info }: (typeof found)[number]) =>
          buildNoteBlock(userId, noteText(country, info)) as unknown as NoteBlock;
        const missing = found.filter(({ info }) => !saved.some((text) => text.includes(info.url)));
        const changed = found.filter((entry) => {
          const [, ...lines] = deltaPlainText(noteOf(entry).text).split("\n");
          const own = saved.find((text) => text.includes(entry.info.url));
          return (
            own && !lines.slice(0, entry.info.lines.length).every((line) => own.includes(line))
          );
        });
        const notes: Block[] = missing.map(noteOf);
        const ops: Json0Op[] =
          index < 0
            ? [
                {
                  p: ["itinerary", "sections", sections.length],
                  li: { ...buildSectionObject(LIST_HEADING), blocks: notes },
                },
              ]
            : notes.map((li, i) => ({
                p: ["itinerary", "sections", index, "blocks", existing.length + i],
                li,
              }));
        if (notes.length > 0) await submit(ops);
        return {
          added: missing,
          changed,
          heading: index < 0 ? LIST_HEADING : sections[index]!.heading,
        };
      },
    );

    const lines = [`Emergency numbers in "${snapshot.title}":`];
    for (const { country, info } of found) {
      lines.push(
        "",
        added.some((entry) => entry.country === country)
          ? `Added ${country}`
          : changed.some((entry) => entry.country === country)
            ? `${country} is already in the list, but its note there says something else. It was left as it is. Tell the user, so they can decide. The page says now:`
            : `${country} is already in the list`,
        ...info.lines.map((line) => `  ${line}`),
        `  Source: ${info.url} (reviewed ${info.reviewed})`,
      );
    }
    if (problems.length > 0) lines.push("", ...problems);
    lines.push("", nextSteps(stays, heading));
    return { content: [{ type: "text", text: lines.join("\n") }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
