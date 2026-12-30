import { describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import {
  listCandidates,
  type PlaceRefMatch,
  resolvePlaceRef,
} from "../../src/resolvers/place-ref.ts";
import { removePlace } from "../../src/tools/remove-place.ts";
import { type Block, isPlaceBlock, type Section, type TripPlan } from "../../src/types.ts";
import { queenstownTrip } from "../fixtures/queenstown-trip.ts";

let id = 1;
const place = (name: string) =>
  ({ id: ++id, type: "place", place: { name, place_id: `ChIJ${id}` } }) as unknown as Block;
const section = (fields: Partial<Section>, names: string[]) =>
  ({
    id: ++id,
    type: "normal",
    mode: "placeList",
    heading: "",
    date: null,
    blocks: names.map(place),
    ...fields,
  }) as Section;
const day = (date: string, ...names: string[]) => section({ mode: "dayPlan", date }, names);

const trip: TripPlan = {
  ...queenstownTrip,
  itinerary: {
    sections: [
      section({ type: "hotels", heading: "Hotels and lodging" }, ["East House", "West House"]),
      day("2026-05-03", "Main Street Diner", "Cup & Cone", "Tea Cup", "Extra Mile Cafe"),
      day("2026-05-04", "1st Street Diner", "Second Cup", "Second Torii Gate"),
      day(
        "2026-05-05",
        "Last Mile Cafe",
        "Burgers on the Beach",
        "Second Cup",
        "Live Music on May 4",
      ),
    ],
  },
};

/** The names a reference leads to, with the day for each when there are several. */
function find(ref: string): string[] {
  const result = resolvePlaceRef(trip, ref);
  if (result.kind === "none") return [];
  const found = result.kind === "unique" ? [result.match] : result.candidates;
  return found.map(({ block, section: { date } }) => {
    const name = isPlaceBlock(block) ? block.place.name! : block.type;
    return found.length > 1 && date ? `${name}, ${date}` : name;
  });
}

describe("a place's own name always leads to that place", () => {
  it.each([
    "1st Street Diner",
    "Second Torii Gate",
    "Last Mile Cafe",
    "Burgers on the Beach",
    "Live Music on May 4",
    "Main Street Diner",
  ])("%s", (name) => {
    expect(find(name)).toEqual([name]);
    expect(find(name.toUpperCase())).toEqual([name]);
  });

  it("asks when the name is there twice, and takes a day or a number to choose", () => {
    expect(find("Second Cup")).toEqual(["Second Cup, 2026-05-04", "Second Cup, 2026-05-05"]);
    expect(find("Second Cup on day 2")).toEqual(["Second Cup"]);
    expect(find("2nd Second Cup")).toEqual(["Second Cup"]);
    expect(resolvePlaceRef(trip, "2nd Second Cup")).toMatchObject({
      match: { section: { date: "2026-05-05" } },
    });
  });

  it("works for part of the name, and with a day behind a name that contains 'on'", () => {
    expect(find("Second Torii")).toEqual(["Second Torii Gate"]);
    expect(find("Burgers on the")).toEqual(["Burgers on the Beach"]);
    expect(find("Burgers on the Beach on day 3")).toEqual(["Burgers on the Beach"]);
    expect(find("Burgers on the Beach on day 1")).toEqual([]);
  });

  it("still reads a number or a day as an instruction when no place has that name", () => {
    expect(find("2nd Cup")).toEqual(["Tea Cup"]);
    expect(find("last Diner")).toEqual(["1st Street Diner"]);
    expect(find("Cup & Cone on day 1")).toEqual(["Cup & Cone"]);
    expect(find("Cup & Cone on day 2")).toEqual([]);
    expect(find("9th Cup")).toEqual([]);
  });
});

describe("a number in front", () => {
  const places = (...names: string[]) => ({
    ...trip,
    itinerary: { sections: [day("2026-05-03", ...names)] },
  });
  it.each([
    ["1st bar", ["Tapas Bar", "21st Bar", "Wine Bar"], "Tapas Bar"],
    ["last bar", ["The Blast Bar", "Wine Bar"], "Wine Bar"],
    ["2nd bar", ["2nd Barbershop", "Tapas Bar", "Wine Bar"], "Tapas Bar"],
    ["1st bar", ["Tapas Bar", "The 1st Bar, Seoul"], "The 1st Bar, Seoul"],
  ])("%s of %j", (ref, names, name) => {
    expect(resolvePlaceRef(places(...names), ref)).toMatchObject({
      kind: "unique",
      match: { block: { place: { name } } },
    });
  });
});

describe("a reference without a name", () => {
  it.each(["on day 1", " on day 1", " "])("%j finds nothing", (ref) => {
    expect(find(ref)).toEqual([]);
  });
});

describe("a place on a day", () => {
  it.each(["day 2", "2026-05-04", "May 4"])("finds it on %s", (written) => {
    expect(resolvePlaceRef(trip, `Second Cup on ${written}`)).toMatchObject({
      kind: "unique",
      match: { section: { date: "2026-05-04" } },
    });
  });

  it("looks in every copy of a day that is in the trip twice", () => {
    const twice = [...trip.itinerary.sections, day("2026-05-04", "Late Copy Cafe")];
    const repeated = { ...trip, itinerary: { sections: twice } };
    expect(resolvePlaceRef(repeated, "Late Copy Cafe on day 2").kind).toBe("unique");
  });
});

describe("a role that several items have", () => {
  it("asks which hotel, instead of taking the first", () => {
    expect(find("the hotel")).toEqual(["East House", "West House"]);
    expect(find("last hotel")).toEqual(["West House"]);
  });

  it("needs no question when there is one, and never takes a note for a hotel", () => {
    const { sections } = trip.itinerary;
    const note = { id: 500, type: "note", text: { ops: [{ insert: "Check in at 3pm\n" }] } };
    const single = { ...sections[0]!, blocks: [note as Block, sections[0]!.blocks[1]!] };
    const one = { ...trip, itinerary: { sections: [single, ...sections.slice(1)] } };
    expect(resolvePlaceRef(one, "the hotel")).toMatchObject({
      kind: "unique",
      match: { block: { place: { name: "West House" } } },
    });
  });

  it("prefers a place that is really called that", () => {
    const named = [...trip.itinerary.sections, day("2026-05-06", "The Hotel")];
    expect(resolvePlaceRef({ ...trip, itinerary: { sections: named } }, "the hotel")).toMatchObject(
      { kind: "unique", match: { section: { date: "2026-05-06" } } },
    );
  });
});

describe("wanderlog_remove_place", () => {
  async function remove(place_ref: string) {
    const submitted: Json0Op[][] = [];
    const entry = { snapshot: structuredClone(trip), version: 1, geos: [] };
    const ctx = {
      pool: {
        get: () => ({
          isSubscribed: true,
          version: 1,
          submit: async (o: Json0Op[]) => void submitted.push(o),
        }),
      },
      tripCache: {
        getEntry: async () => entry,
        applyLocalOp: (_key: string, ops: Json0Op[]) => {
          entry.snapshot = applyOp(entry.snapshot, ops);
        },
        invalidate: () => {},
      },
    } as unknown as AppContext;
    const result = await removePlace(ctx, { trip_key: "abc", place_ref });
    return { text: result.content[0]!.text, saves: submitted.length };
  }

  it("removes nothing when several places match, and counts them all", async () => {
    const { text, saves } = await remove("e");
    expect(saves).toBe(0);
    expect(text).toContain('"e" matches 13 places');
    expect(text).toContain("and 3 more");
  });
});

describe("the list of candidates", () => {
  const flight = (number: number) =>
    ({
      id: ++id,
      type: "flight",
      flightInfo: { airline: { iata: "SQ" }, number },
    }) as unknown as Block;
  const sections = [
    ...trip.itinerary.sections,
    section({ type: "flights", heading: "Flights" }, []),
    section({ heading: "Food" }, ["Second Cup", "Second Cup"]),
    day("2026-05-06", "Night Market", "Night Market"),
  ];
  sections[4]!.blocks = [flight(7552), flight(7553)];
  const full = { ...trip, itinerary: { sections } };

  it.each(["the hotel", "my flight", "Street Diner", "Second Cup", "Night Market", "Mile", "cup"])(
    "gives each candidate for %j a reference that leads to it",
    (ref) => {
      const result = resolvePlaceRef(full, ref);
      if (result.kind !== "ambiguous") throw new Error(`"${ref}" should have several candidates`);
      const list = listCandidates(full, ref, result.candidates);
      const suggested = [...list.matchAll(/: use "(.+)"$/gm)].map((m) => m[1]!);
      expect(suggested).toHaveLength(result.candidates.length);
      expect(suggested.map((option) => resolvePlaceRef(full, option))).toEqual(
        result.candidates.map((match) => ({ kind: "unique", match })),
      );
    },
  );

  it("prefers a day over a number, which changes when another one is removed", () => {
    const { candidates } = resolvePlaceRef(trip, "Second Cup") as { candidates: PlaceRefMatch[] };
    expect(listCandidates(trip, "Second Cup", candidates)).toBe(
      [
        '  1. Second Cup — day 2026-05-04: use "Second Cup on 2026-05-04"',
        '  2. Second Cup — day 2026-05-05: use "Second Cup on 2026-05-05"',
      ].join("\n"),
    );
  });
});
