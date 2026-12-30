import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AppContext } from "../../src/context.ts";
import { WanderlogAuthError, WanderlogError } from "../../src/errors.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { addPlaces, addPlacesInputSchema } from "../../src/tools/add-places.ts";
import type { PlaceBlock } from "../../src/types.ts";
import { checklistTrip } from "../fixtures/checklist-trip.ts";

const KNOWN: Record<string, { name: string; place_id: string; formatted_address: string }> = {
  "Louvre Museum": {
    name: "Louvre Museum",
    place_id: "ChIJlouvre",
    formatted_address: "Rue de Rivoli",
  },
  "Musée d'Orsay": {
    name: "Musée d'Orsay",
    place_id: "ChIJorsay",
    formatted_address: "Quai d'Orsay",
  },
  "tapas bar": { name: "Bodega", place_id: "ChIJbodega", formatted_address: "Rue 1" },
  "Café de Flore": {
    name: "Café de Flore",
    place_id: "ChIJflore",
    formatted_address: "Bd Saint-Germain",
  },
};

function makeFakeContext() {
  const entry = { snapshot: structuredClone(checklistTrip), version: 1, geos: [] };
  const submitted: Json0Op[][] = [];
  const search = vi.fn(async ({ input }: { input: string }) => {
    if (input === "expired login") throw new WanderlogAuthError();
    const known = KNOWN[input];
    return known ? [{ place_id: known.place_id, description: known.name }] : [];
  });
  const ctx = {
    userId: 1,
    rest: {
      searchPlacesAutocomplete: search,
      getPlaceDetails: async (id: string) => Object.values(KNOWN).find((p) => p.place_id === id)!,
      getPlacePhotos: async () => ["photo"],
    },
    pool: {
      get: () => ({
        isSubscribed: true,
        version: 1,
        submit: async (ops: Json0Op[]) => void submitted.push(ops),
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
  const day = (date: string) =>
    entry.snapshot.itinerary.sections.find((s) => s.date === date)!.blocks as PlaceBlock[];
  return { ctx, submitted, search, day };
}

const DAY = "2026-06-02";
const plan = {
  trip_key: "T",
  day: DAY,
  places: [
    { place: "Louvre Museum", start_time: "09:00", end_time: "11:30", note: "Book **ahead**" },
    { place: "Musée d'Orsay" },
    { place_id: "ChIJflore", start_time: "15:00" },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe("addPlaces", () => {
  it("adds every place in order, with its note and times, in one submit", async () => {
    const { ctx, submitted, day } = makeFakeContext();
    const result = await addPlaces(ctx, plan);
    expect(result.content[0]!.text).toBe(
      [
        'Added 3 places to day 2026-06-02 in "Trip to Barcelona", in this order:',
        "  09:00–11:30 Louvre Museum — Rue de Rivoli",
        "  Musée d'Orsay — Quai d'Orsay",
        "  15:00 Café de Flore — Bd Saint-Germain",
      ].join("\n"),
    );
    expect(submitted).toHaveLength(1);
    expect(day(DAY).map((b) => [b.place.name, b.startTime, b.endTime, b.imageKeys])).toEqual([
      ["Louvre Museum", "09:00", "11:30", ["photo"]],
      ["Musée d'Orsay", undefined, undefined, ["photo"]],
      ["Café de Flore", "15:00", undefined, ["photo"]],
    ]);
    expect(JSON.stringify(day(DAY)[0]!.text)).toContain("ahead");
    expect(new Set(day(DAY).map((b) => b.id)).size).toBe(3);
  });

  it("adds after what the day already has", async () => {
    const { ctx, day } = makeFakeContext();
    const before = structuredClone(day("2026-06-01"));
    await addPlaces(ctx, { ...plan, day: "day 1" });
    expect(before.length).toBeGreaterThan(0);
    expect(day("2026-06-01").slice(0, before.length)).toEqual(before);
    expect(day("2026-06-01")).toHaveLength(before.length + 3);
  });

  it("leaves out what it cannot find or what is there already, and says so", async () => {
    const { ctx, submitted } = makeFakeContext();
    const places = [
      ...plan.places,
      { place: "nowhere" },
      { place: "Louvre Museum", start_time: "09:00" },
    ];
    const result = await addPlaces(ctx, { ...plan, places });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Added 3 places");
    expect(result.content[0]!.text).toContain(
      "Not added:\n  nowhere: not found\n  Louvre Museum: already there at 09:00",
    );
    expect(submitted).toHaveLength(1);
  });

  it("lists what is there already once, also when the save is repeated", async () => {
    const { ctx } = makeFakeContext();
    let sends = 0;
    ctx.pool.get = () =>
      ({
        isSubscribed: true,
        version: 1,
        submit: async () => {
          if (++sends === 1) throw new WanderlogError("Too many requests", "rate_limited");
        },
      }) as never;
    vi.useFakeTimers();
    const twice = [...plan.places, { place: "Louvre Museum", start_time: "09:00" }];
    const reply = addPlaces(ctx, { ...plan, places: twice });
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    expect((await reply).content[0]!.text.match(/already there/g)).toHaveLength(1);
    expect(sends).toBe(2);
  });

  it("says when a match has another name than the one asked for", async () => {
    const { ctx } = makeFakeContext();
    const text = async (place: string) =>
      (await addPlaces(ctx, { ...plan, places: [{ place }] })).content[0]!.text;
    expect(await text("tapas bar")).toContain('No result is called "tapas bar"');
    expect(await text("Louvre Museum")).not.toContain("No result");
  });

  it("adds nothing twice when the same call is sent again", async () => {
    const { ctx, submitted, day } = makeFakeContext();
    await addPlaces(ctx, plan);
    const again = await addPlaces(ctx, plan);
    expect(again.isError).toBeUndefined();
    expect(again.content[0]!.text).toContain("Nothing new to add");
    expect(submitted).toHaveLength(1);
    expect(day(DAY)).toHaveLength(3);
  });

  it("still allows a second visit at another time", async () => {
    const { ctx, day } = makeFakeContext();
    await addPlaces(ctx, plan);
    await addPlaces(ctx, { ...plan, places: [{ place: "Louvre Museum", start_time: "18:00" }] });
    expect(day(DAY)).toHaveLength(4);
  });

  it("saves nothing when a lookup fails for any reason but an unknown name", async () => {
    const { ctx, submitted } = makeFakeContext();
    const result = await addPlaces(ctx, {
      ...plan,
      places: [...plan.places, { place: "expired login" }],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Nothing was added");
    expect(result.content[0]!.text).toContain("WANDERLOG_COOKIE");
    expect(submitted).toHaveLength(0);
  });

  it.each([
    ["a place with no name", { places: [{ note: "?" }] }],
    [
      "times the wrong way round",
      { places: [{ place: "Musée d'Orsay", start_time: "12:00", end_time: "11:00" }] },
    ],
    ["a day outside the trip", { day: "2030-01-01" }],
    ["a list that does not exist", { section: "Museums" }],
  ])("refuses %s before looking anything up", async (_case, change) => {
    const { ctx, submitted, search } = makeFakeContext();
    const result = await addPlaces(ctx, { ...plan, ...change });
    expect(result.isError).toBe(true);
    expect(search).not.toHaveBeenCalled();
    expect(submitted).toHaveLength(0);
  });

  it("takes 1 to 15 places", () => {
    const schema = z.object(addPlacesInputSchema);
    const places = (n: number) => ({
      trip_key: "T",
      places: Array(n).fill({ place: "Musée d'Orsay" }),
    });
    expect([0, 1, 15, 16].map((n) => schema.safeParse(places(n)).success)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("makes the same edit every time", async () => {
    const runs = [];
    for (let i = 0; i < 5; i++) {
      let id = 0;
      vi.spyOn(Math, "random").mockImplementation(() => ++id / 1000);
      const { ctx, submitted } = makeFakeContext();
      runs.push({ reply: await addPlaces(ctx, plan), submitted });
    }
    for (const run of runs) expect(run).toEqual(runs[0]);
  });
});
