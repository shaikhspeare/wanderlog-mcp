import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { getTravelTimes, legKey } from "../../src/tools/get-travel-times.ts";
import type { RestClient } from "../../src/transport/rest.ts";
import type { PlaceBlock, TripPlan } from "../../src/types.ts";
import { checklistTrip } from "../fixtures/checklist-trip.ts";
import { queenstownTrip } from "../fixtures/queenstown-trip.ts";

function makeFakeContext(trip: TripPlan, rest: Record<string, unknown> = {}, country = "Japan") {
  const entry = {
    snapshot: structuredClone(trip),
    version: 1,
    geos: [{ id: 2, name: "Kyoto", countryName: country, latitude: 35.01, longitude: 135.77 }],
  };
  return { ctx: { rest, tripCache: { getEntry: async () => entry } } as unknown as AppContext };
}

describe("get_travel_times", () => {
  function tripWithRoutedDay(): { trip: TripPlan; day: TripPlan["itinerary"]["sections"][number] } {
    const trip = structuredClone(queenstownTrip);
    const placeBlocks = trip.itinerary.sections.flatMap((s) =>
      s.blocks.filter((b) => b.type === "place"),
    );
    const day = trip.itinerary.sections.find((s) => s.mode === "dayPlan")!;
    day.blocks = placeBlocks.slice(0, 2);
    return { trip, day };
  }

  it("builds one run per day and reports legs and totals", async () => {
    const { trip, day } = tripWithRoutedDay();
    const places = day.blocks.filter((b) => b.type === "place") as Array<{
      place: { place_id: string; name: string };
    }>;
    expect(places.length).toBeGreaterThanOrEqual(2);
    const getDistances = vi.fn(async (args: { travelMode: string }) => {
      const out: Record<string, unknown> = {};
      for (let i = 0; i < places.length - 1; i++) {
        out[legKey(places[i]!.place.place_id, places[i + 1]!.place.place_id, args.travelMode)] = {
          fromPlaceId: places[i]!.place.place_id,
          toPlaceId: places[i + 1]!.place.place_id,
          travelMode: args.travelMode,
          route: {
            distance: { value: 1500, text: "1.5 km" },
            duration: { value: 600, text: "10 min" },
          },
        };
      }
      return out;
    });
    const { ctx } = makeFakeContext(trip, { getDistances });
    const res = await getTravelTimes(ctx, {
      trip_key: "T",
      day: day.date!,
      travel_mode: "walking",
    });
    expect(res.isError).toBeUndefined();
    const call = getDistances.mock.calls[0]![0] as {
      travelMode: string;
      placeRuns: Array<{ sectionId: number; places: unknown[] }>;
    };
    expect(call.travelMode).toBe("walking");
    expect(call.placeRuns).toHaveLength(1);
    expect(call.placeRuns[0]!.sectionId).toBe(day.id);
    expect(res.content[0]!.text).toContain(
      `${places[0]!.place.name} → ${places[1]!.place.name}: 10 min (1.5 km)`,
    );
    expect(res.content[0]!.text).toContain("total");
  });

  it("defaults to the trip's default travel mode", async () => {
    const { trip } = tripWithRoutedDay();
    trip.itinerary.options = { defaultTravelMode: "transit" };
    const getDistances = vi.fn(async () => ({}));
    const { ctx } = makeFakeContext(trip, { getDistances });
    await getTravelTimes(ctx, { trip_key: "T" });
    expect((getDistances.mock.calls[0]![0] as { travelMode: string }).travelMode).toBe("transit");
  });

  it("explains when a day has fewer than two placed stops", async () => {
    const { ctx } = makeFakeContext(checklistTrip, { getDistances: vi.fn() });
    const res = await getTravelTimes(ctx, { trip_key: "T", day: "2026-06-04" });
    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toContain("fewer than two places");
  });

  /** Answers every leg asked for, the way Wanderlog does: metres, seconds, and text in mixed units. */
  const answering = (legs: Array<[metres: number, seconds: number] | null>) =>
    vi.fn(async (args: Parameters<RestClient["getDistances"]>[0]) => {
      const { places } = args.placeRuns[0]!;
      return Object.fromEntries(
        places.slice(1).map((to, i) => [
          legKey(places[i]!.id, to.id, args.travelMode),
          {
            route: legs[i] && {
              distance: { value: legs[i]![0], text: "2.6 mi" },
              duration: { value: legs[i]![1], text: "14 mins" },
            },
          },
        ]),
      );
    });

  function threeStops(): TripPlan {
    const { trip, day } = tripWithRoutedDay();
    const [first] = day.blocks as PlaceBlock[];
    day.blocks = ["A", "B", "C"].map((name, i) => ({
      ...structuredClone(first!),
      id: i + 1,
      place: { ...first!.place, name, place_id: `ChIJ${name}` },
    }));
    return trip;
  }

  const ask = async (legs: Parameters<typeof answering>[0], country?: string, mode?: "walking") =>
    (
      await getTravelTimes(
        makeFakeContext(threeStops(), { getDistances: answering(legs) }, country).ctx,
        { trip_key: "T", day: "day 1", travel_mode: mode },
      )
    ).content[0]!.text;

  it("gives legs and totals in the same units, and rounds the total as a whole", async () => {
    const text = await ask([
      [4220.6, 816.1],
      [42_000, 6383],
    ]);
    expect(text).toContain("A → B: 14 min (4.2 km)");
    expect(text).toContain("B → C: 1h 46m (42 km)");
    expect(text).toContain("total 2h 0m, 46 km");
  });

  it("says so when the total leaves out a leg with no route", async () => {
    const text = await ask([[1000, 300], null]);
    expect(text).toContain("B → C: no route");
    expect(text).toContain("total 5 min, 1.0 km, without the 1 leg that has no route");
  });

  it("warns that driving times run short in South Korea, and only there", async () => {
    const legs: Parameters<typeof answering>[0] = [
      [1000, 300],
      [1000, 300],
    ];
    expect(await ask(legs, "South Korea")).toContain("Naver Map");
    expect(await ask(legs, "South Korea", "walking")).not.toContain("Naver Map");
    expect(await ask(legs, "Japan")).not.toContain("Naver Map");
  });

  it("warns too when the destination is the whole country", async () => {
    const { ctx } = makeFakeContext(threeStops(), { getDistances: answering([null, null]) });
    const entry = await ctx.tripCache.getEntry("T");
    entry.geos = [{ id: 3, name: "South Korea", latitude: 36.5, longitude: 127.9 }];
    const { content } = await getTravelTimes(ctx, { trip_key: "T", day: "day 1" });
    expect(content[0]!.text).toContain("Naver Map");
  });

  it("names the stops it has to leave out", async () => {
    const trip = threeStops();
    const day = trip.itinerary.sections.find((s) => s.mode === "dayPlan")!;
    delete (day.blocks[1] as PlaceBlock).place.geometry;
    const { ctx } = makeFakeContext(trip, { getDistances: answering([[1000, 300]]) });
    const { content } = await getTravelTimes(ctx, { trip_key: "T", day: "day 1" });
    expect(content[0]!.text).toContain("A → C: 5 min");
    expect(content[0]!.text).toContain("Left out, as it has no location: B");
    expect(await ask([null, null])).not.toContain("Left out");
  });

  it("gives the same answer every time", async () => {
    const legs: Parameters<typeof answering>[0] = [[4220.6, 816.1], null];
    const replies = await Promise.all([ask(legs), ask(legs), ask(legs), ask(legs)]);
    expect(new Set(replies).size).toBe(1);
  });

  it("does not guess between two lists with the same name", async () => {
    const trip = threeStops();
    for (const id of [8001, 8002]) {
      trip.itinerary.sections.push({
        ...structuredClone(trip.itinerary.sections.find((s) => s.mode === "dayPlan")!),
        id,
        mode: "placeList",
        heading: "Food",
        date: null,
      });
    }
    const getDistances = answering([]);
    const res = await getTravelTimes(makeFakeContext(trip, { getDistances }).ctx, {
      trip_key: "T",
      day: "Food",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain('2 lists are called "Food"');
    expect(getDistances).not.toHaveBeenCalled();
  });
});
