import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { formatPlaceDetails, getPlaceDetails } from "../../src/tools/get-place-details.ts";
import type { PlaceBlock, TripPlan } from "../../src/types.ts";
import { checklistTrip } from "../fixtures/checklist-trip.ts";

function fresh(trip: TripPlan): TripPlan {
  return structuredClone(trip);
}

function makeFakeContext(trip: TripPlan, rest: Record<string, unknown> = {}) {
  const entry = {
    snapshot: structuredClone(trip),
    version: 1,
    geos: [{ id: 1, name: "Barcelona", latitude: 41.38, longitude: 2.17 }],
  };
  return { ctx: { rest, tripCache: { getEntry: async () => entry } } as unknown as AppContext };
}

describe("get_place_details", () => {
  const detail = {
    name: "Sagrada Família",
    place_id: "ChIJk_s92NyipBIRUMnDG8Kq2Js",
    formatted_address: "C/ de Mallorca, 401, Barcelona",
    rating: 4.7,
    user_ratings_total: 200000,
    website: "https://sagradafamilia.org",
    international_phone_number: "+34 932 08 04 14",
    opening_hours: { weekday_text: ["Monday: 9:00 AM – 6:00 PM", "Tuesday: 9:00 AM – 6:00 PM"] },
    types: ["church", "tourist_attraction"],
    geometry: { location: { lat: 41.4036, lng: 2.1744 } },
  };

  it("requires place or place_id", async () => {
    const { ctx } = makeFakeContext(checklistTrip);
    const res = await getPlaceDetails(ctx, { trip_key: "T" });
    expect(res.isError).toBe(true);
  });

  it("uses place_id directly when given", async () => {
    const getPlaceDetailsFn = vi.fn(async () => detail);
    const { ctx } = makeFakeContext(checklistTrip, { getPlaceDetails: getPlaceDetailsFn });
    const res = await getPlaceDetails(ctx, { trip_key: "T", place_id: detail.place_id });
    expect(getPlaceDetailsFn).toHaveBeenCalledWith(detail.place_id);
    expect(res.content[0]!.text).toContain("Monday: 9:00 AM");
    expect(res.content[0]!.text).toContain("+34 932 08 04 14");
  });

  it("prefers a place already in the trip and refetches by its place_id", async () => {
    const trip = fresh(checklistTrip);
    const inTrip = trip.itinerary.sections
      .flatMap((s) => s.blocks)
      .find((b): b is PlaceBlock => b.type === "place")!;
    const getPlaceDetailsFn = vi.fn(async () => ({ ...detail, name: inTrip.place.name }));
    const autocomplete = vi.fn();
    const { ctx } = makeFakeContext(trip, {
      getPlaceDetails: getPlaceDetailsFn,
      searchPlacesAutocomplete: autocomplete,
    });
    const res = await getPlaceDetails(ctx, { trip_key: "T", place: inTrip.place.name });
    expect(getPlaceDetailsFn).toHaveBeenCalledWith(inTrip.place.place_id);
    expect(autocomplete).not.toHaveBeenCalled();
    expect(res.content[0]!.text).toContain(`in "${trip.title}"`);
  });

  it("falls back to search when the place is not in the trip", async () => {
    const trip = fresh(checklistTrip);
    const autocomplete = vi.fn(async () => [{ place_id: detail.place_id, description: "Sagrada" }]);
    const getPlaceDetailsFn = vi.fn(async () => detail);
    const { ctx } = makeFakeContext(trip, {
      searchPlacesAutocomplete: autocomplete,
      getPlaceDetails: getPlaceDetailsFn,
    });
    const res = await getPlaceDetails(ctx, { trip_key: "T", place: "Bar del Pla" });
    expect(autocomplete).toHaveBeenCalled();
    expect(res.content[0]!.text).toContain("not in the trip");
  });

  it("formats without optional fields", () => {
    const text = formatPlaceDetails({ name: "X", place_id: "p1" }, "test");
    expect(text).toContain("X");
    expect(text).not.toContain("Rating");
    expect(text).not.toContain("Opening hours");
  });
});
