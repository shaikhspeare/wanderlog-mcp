import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { getTravelTimes, legKey } from "../../src/tools/get-travel-times.ts";
import type { TripPlan } from "../../src/types.ts";
import { checklistTrip } from "../fixtures/checklist-trip.ts";
import { queenstownTrip } from "../fixtures/queenstown-trip.ts";

function makeFakeContext(trip: TripPlan, rest: Record<string, unknown> = {}) {
  const entry = {
    snapshot: structuredClone(trip),
    version: 1,
    geos: [{ id: 2, name: "Kyoto", latitude: 35.01, longitude: 135.77 }],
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
});
