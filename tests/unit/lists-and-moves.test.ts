import { describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { resolvePlaceRef } from "../../src/resolvers/place-ref.ts";
import { addChecklist } from "../../src/tools/add-checklist.ts";
import { addNote } from "../../src/tools/add-note.ts";
import { addPlace } from "../../src/tools/add-place.ts";
import { addSection } from "../../src/tools/add-section.ts";
import { formatSections, listSections } from "../../src/tools/list-sections.ts";
import { movePlace } from "../../src/tools/move-place.ts";
import { resolveListRef } from "../../src/tools/shared.ts";
import { isPlaceBlock, type Section, type TripPlan } from "../../src/types.ts";

let nextId = 1000;
function place(name: string, note?: string) {
  return {
    id: nextId++,
    type: "place",
    place: { name, place_id: `pid-${name}` },
    ...(note ? { text: { ops: [{ insert: `${note}\n` }] } } : {}),
  };
}
function section(partial: Partial<Section> & { heading: string }): Section {
  return {
    id: nextId++,
    type: "normal",
    mode: "placeList",
    date: null,
    blocks: [],
    ...partial,
  } as Section;
}

function makeTrip(): TripPlan {
  return {
    title: "Japan 2027",
    key: "japan",
    itinerary: {
      sections: [
        section({
          heading: "Places to visit",
          blocks: [
            place("Hakata Ramen Kazu", "RAMEN · tonkotsu"),
            place("Ichiran Shibuya", "RAMEN · solo booths"),
            place("Fuunji", "RAMEN · tsukemen"),
            place("Bar in the Sky"),
            place("Tsuta"),
          ] as Section["blocks"],
        }),
        section({
          heading: "Ramen",
          blocks: [place("Hakata Ramen Kazu", "older copy")] as Section["blocks"],
        }),
        section({ heading: "Sushi" }),
        section({
          heading: "Hotels",
          type: "hotels",
          blocks: [place("Park Hyatt")] as Section["blocks"],
        }),
        section({
          heading: "",
          mode: "dayPlan",
          date: "2027-01-20",
          blocks: [place("Tsuta")] as Section["blocks"],
        }),
        section({ heading: "Kyoto", mode: "dayPlan", date: "2027-01-21" }),
      ],
    },
  } as unknown as TripPlan;
}

function makeFakeContext(trip = makeTrip()) {
  const submittedOps: Json0Op[][] = [];
  const entry = { snapshot: structuredClone(trip), version: 1, geos: [] };
  const client = {
    isSubscribed: true,
    version: 1,
    async submit(ops: Json0Op[]) {
      submittedOps.push(ops);
      this.version += 1;
    },
  };
  const ctx = {
    userId: 1,
    pool: { get: () => client },
    tripCache: {
      get: async () => entry.snapshot,
      getEntry: async () => entry,
      applyLocalOp: (_key: string, ops: Json0Op[], version: number) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
        entry.version = version;
      },
      invalidate: () => {},
    },
  } as unknown as AppContext;
  return { ctx, entry, submittedOps };
}

function namesIn(trip: TripPlan, heading: string): string[] {
  const found = trip.itinerary.sections.find((s) => s.mode !== "dayPlan" && s.heading === heading);
  return (found?.blocks ?? []).filter(isPlaceBlock).map((b) => b.place.name);
}

describe("place refs with an 'in <list>' filter", () => {
  const trip = makeTrip();

  it("narrows a repeated name to one list", () => {
    expect(resolvePlaceRef(trip, "Hakata Ramen Kazu").kind).toBe("ambiguous");
    const inRamen = resolvePlaceRef(trip, "Kazu in Ramen");
    expect(inRamen.kind).toBe("unique");
    if (inRamen.kind === "unique") expect(inRamen.match.section.heading).toBe("Ramen");
    const inDefault = resolvePlaceRef(trip, "kazu in places to visit");
    expect(inDefault.kind).toBe("unique");
    if (inDefault.kind === "unique") {
      expect(inDefault.match.section.heading).toBe("Places to visit");
    }
  });

  it("returns none when the list exists but the place is not in it", () => {
    expect(resolvePlaceRef(trip, "Kazu in Sushi").kind).toBe("none");
  });

  it("treats 'in' as part of the name when the rest is not a list", () => {
    const result = resolvePlaceRef(trip, "Bar in the Sky");
    expect(result.kind).toBe("unique");
  });

  it("combines with ordinals", () => {
    const result = resolvePlaceRef(trip, "1st Kazu in Ramen");
    expect(result.kind).toBe("unique");
  });

  it("still supports day filters", () => {
    const result = resolvePlaceRef(trip, "Tsuta on day 1");
    expect(result.kind).toBe("unique");
    if (result.kind === "unique") expect(result.match.section.mode).toBe("dayPlan");
  });
});

describe("wanderlog_list_sections", () => {
  it("lists every section with its type and item count", () => {
    const text = formatSections(makeTrip());
    expect(text).toContain('Sections in "Japan 2027" (6):');
    expect(text).toContain("Places to visit · places_to_visit · 5 places");
    expect(text).toContain("Ramen · custom_list · 1 place");
    expect(text).toContain("Sushi · custom_list · empty");
    expect(text).toContain("Hotels · hotels · 1 hotel");
    expect(text).toContain("Day 1 (2027-01-20) · day · 1 place");
    expect(text).toContain("Day 2 (2027-01-21) — Kyoto · day · empty");
  });

  it("is served by the tool without mutating", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await listSections(ctx, { trip_key: "japan" });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Sushi · custom_list");
    expect(submittedOps).toHaveLength(0);
  });
});

describe("add_section exist_ok", () => {
  it("returns an equivalent existing list without writing", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await addSection(ctx, { trip_key: "japan", heading: "ramen", exist_ok: true });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('List "Ramen" already exists');
    expect(submittedOps).toHaveLength(0);
  });

  it("still rejects duplicates without exist_ok", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await addSection(ctx, { trip_key: "japan", heading: "Ramen" });
    expect(result.isError).toBe(true);
    expect(submittedOps).toHaveLength(0);
  });

  it("creates the list when it does not exist", async () => {
    const { ctx, entry } = makeFakeContext();
    const result = await addSection(ctx, { trip_key: "japan", heading: "Coffee", exist_ok: true });
    expect(result.isError).toBeUndefined();
    expect(entry.snapshot.itinerary.sections.some((s) => s.heading === "Coffee")).toBe(true);
  });

  it("does not treat a partial name as existing", async () => {
    const { ctx, entry } = makeFakeContext();
    await addSection(ctx, { trip_key: "japan", heading: "Sush", exist_ok: true });
    expect(entry.snapshot.itinerary.sections.some((s) => s.heading === "Sush")).toBe(true);
  });
});

describe("move_place with place_refs", () => {
  const refs = ["Kazu in Places to visit", "Ichiran", "Fuunji"];

  it("moves several places in one atomic submission, keeping order and notes", async () => {
    const { ctx, entry, submittedOps } = makeFakeContext();
    const before = structuredClone(entry.snapshot);
    const result = await movePlace(ctx, {
      trip_key: "japan",
      place_refs: refs,
      target_section: "ramen",
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Moved 3 of 3 places");
    expect(submittedOps).toHaveLength(1);
    expect(namesIn(entry.snapshot, "Ramen")).toEqual([
      "Hakata Ramen Kazu",
      "Hakata Ramen Kazu",
      "Ichiran Shibuya",
      "Fuunji",
    ]);
    expect(namesIn(entry.snapshot, "Places to visit")).toEqual(["Bar in the Sky", "Tsuta"]);

    const original = before.itinerary.sections[0]!.blocks.slice(0, 3);
    const moved = entry.snapshot.itinerary.sections[1]!.blocks.slice(1);
    expect(moved).toEqual(original);
  });

  it("inserts consecutively from a position", async () => {
    const { ctx, entry } = makeFakeContext();
    await movePlace(ctx, {
      trip_key: "japan",
      place_refs: ["Ichiran", "Fuunji"],
      target_section: "Ramen",
      position: 1,
    });
    expect(namesIn(entry.snapshot, "Ramen")).toEqual([
      "Ichiran Shibuya",
      "Fuunji",
      "Hakata Ramen Kazu",
    ]);
  });

  it("writes nothing when any reference is ambiguous or missing", async () => {
    const { ctx, entry, submittedOps } = makeFakeContext();
    const before = structuredClone(entry.snapshot);
    const result = await movePlace(ctx, {
      trip_key: "japan",
      place_refs: ["Hakata Ramen Kazu", "Ichiran", "Nonexistent Noodles"],
      target_section: "Ramen",
    });
    expect(result.isError).toBe(true);
    const text = result.content[0]!.text;
    expect(text).toContain("No places were moved");
    expect(text).toContain('"Hakata Ramen Kazu": ambiguous');
    expect(text).toContain('"Nonexistent Noodles": not found');
    expect(submittedOps).toHaveLength(0);
    expect(entry.snapshot).toEqual(before);
  });

  it("rejects two refs that resolve to the same place", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await movePlace(ctx, {
      trip_key: "japan",
      place_refs: ["Ichiran", "Ichiran Shibuya"],
      target_section: "Ramen",
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("same place");
    expect(submittedOps).toHaveLength(0);
  });

  it("rejects an unknown destination list and lists the available ones", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await movePlace(ctx, {
      trip_key: "japan",
      place_refs: ["Ichiran"],
      target_section: "Tsukemen",
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('"Ramen"');
    expect(result.content[0]!.text).toContain('"Sushi"');
    expect(submittedOps).toHaveLength(0);
  });

  it("requires exactly one of place_ref and place_refs", async () => {
    const { ctx, submittedOps } = makeFakeContext();
    const result = await movePlace(ctx, {
      trip_key: "japan",
      place_ref: "Ichiran",
      place_refs: ["Fuunji"],
      target_section: "Ramen",
    });
    expect(result.isError).toBe(true);
    expect(submittedOps).toHaveLength(0);
  });
});

describe("generality edge cases", () => {
  function tripWith(headings: string[], places: Array<[string, string]> = []): TripPlan {
    const trip = makeTrip();
    for (const heading of headings) trip.itinerary.sections.push(section({ heading }));
    for (const [name, heading] of places) {
      const target = trip.itinerary.sections.find((s) => s.heading === heading)!;
      target.blocks.push(place(name) as Section["blocks"][number]);
    }
    return trip;
  }

  it("does not let '&'/'and' tip a partial match toward the wrong list", () => {
    const trip = tripWith(["Food & Drink", "Other Foods"]);
    expect(resolveListRef(trip, "food", { allowPartial: true }).kind).toBe("ambiguous");
  });

  it("matches whole words only, never prefixes", () => {
    const trip = tripWith(["Barcelona Tapas"]);
    expect(resolveListRef(trip, "bar", { allowPartial: true }).kind).toBe("none");
    expect(resolveListRef(trip, "tapas", { allowPartial: true }).kind).toBe("unique");
  });

  it.each([
    ["Churches", "church"],
    ["Boxes", "box"],
    ["Glasses", "glass"],
    ["Bakeries", "bakery"],
  ])("treats %s and %s as the same list", (heading, ref) => {
    const result = resolveListRef(tripWith([heading]), ref, { allowPartial: true });
    expect(result.kind).toBe("unique");
  });

  it("falls back to the full place name when the 'in' list does not hold it", () => {
    const trip = tripWith(["Napoli"], [["Pizza in Napoli", "Places to visit"]]);
    const result = resolvePlaceRef(trip, "Pizza in Napoli");
    expect(result.kind).toBe("unique");
    if (result.kind === "unique") expect(result.match.section.heading).toBe("Places to visit");
  });

  it("works with non-English list names", () => {
    const trip = tripWith(["ラーメン", "Cafés & Pâtisseries"]);
    expect(resolveListRef(trip, "ラーメン", { allowPartial: true }).kind).toBe("unique");
    expect(resolveListRef(trip, "cafes and patisseries", { allowPartial: true }).kind).toBe(
      "unique",
    );
  });
});

describe("partial list names on write paths", () => {
  type Result = { content: Array<{ text: string }>; isError?: boolean };
  const writes: Array<[string, (ctx: AppContext, list: string) => Promise<Result>]> = [
    [
      "add_place",
      (ctx, list) => addPlace(ctx, { trip_key: "japan", place_id: "x", section: list }),
    ],
    ["add_note", (ctx, list) => addNote(ctx, { trip_key: "japan", text: "hi", section: list })],
    [
      "add_checklist",
      (ctx, list) => addChecklist(ctx, { trip_key: "japan", items: ["a"], section: list }),
    ],
    [
      "move_place",
      (ctx, list) =>
        movePlace(ctx, { trip_key: "japan", place_ref: "Fuunji", target_section: list }),
    ],
  ];

  function contextWith(...headings: string[]) {
    const trip = makeTrip();
    for (const heading of headings) trip.itinerary.sections.push(section({ heading }));
    const fake = makeFakeContext(trip);
    Object.assign(fake.ctx, {
      rest: {
        getPlaceDetails: async () => ({ name: "Test Place", place_id: "x" }),
        getPlacePhotos: async () => [],
      },
    });
    return fake;
  }

  it.each(writes)("%s reports a partial match in its result", async (_name, write) => {
    const { ctx, entry } = contextWith("Coffee Shops");
    const result = await write(ctx, "coffee");
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('"Coffee Shops" (partial match for "coffee")');
    const list = entry.snapshot.itinerary.sections.find((s) => s.heading === "Coffee Shops")!;
    expect(list.blocks).toHaveLength(1);
  });

  it.each(writes)("%s stays quiet for an equivalent name", async (_name, write) => {
    const { ctx } = contextWith("Coffee Shops");
    const result = await write(ctx, "coffee shop");
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).not.toContain("partial match");
  });

  it.each(writes)("%s writes nothing when several lists match", async (_name, write) => {
    const { ctx, submittedOps } = contextWith("Rooftop Bars", "Rooftop Bars and Restaurants");
    const result = await write(ctx, "rooftop");
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("ambiguous");
    expect(submittedOps).toHaveLength(0);
  });

  it.each(writes)("%s writes nothing for a typo", async (_name, write) => {
    const { ctx, submittedOps } = contextWith("Coffee Shops");
    const result = await write(ctx, "cofee");
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('"Coffee Shops"');
    expect(submittedOps).toHaveLength(0);
  });

  it("is off unless a caller opts in", () => {
    const { entry } = contextWith("Coffee Shops");
    expect(resolveListRef(entry.snapshot, "coffee").kind).toBe("none");
  });
});
