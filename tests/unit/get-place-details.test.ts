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
    expect(res.content[0]!.text).toContain('No result is called "Bar del Pla"');
  });

  it("does not look up a flight as if it were a place", async () => {
    const trip = fresh(checklistTrip);
    const flight = { id: 77, type: "flight", flightInfo: { number: 12 } };
    trip.itinerary.sections.push({
      ...trip.itinerary.sections[0]!,
      id: 78,
      type: "flights",
      blocks: [flight as never],
    });
    const autocomplete = vi.fn();
    const { ctx } = makeFakeContext(trip, { searchPlacesAutocomplete: autocomplete });
    const res = await getPlaceDetails(ctx, { trip_key: "T", place: "the flight" });
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain("is a flight, not a place");
    expect(autocomplete).not.toHaveBeenCalled();
  });

  it("formats without optional fields", () => {
    const text = formatPlaceDetails({ name: "X", place_id: "p1" }, "test");
    expect(text).toContain("X");
    expect(text).not.toContain("Rating");
    expect(text).not.toContain("Opening hours");
  });

  /** The fixture's Park Güell, open every day but Tuesday, pinned on the given days as well. */
  function pinned(...extraDays: string[]) {
    const trip = fresh(checklistTrip);
    const days = trip.itinerary.sections.filter((s) => s.mode === "dayPlan");
    const park = days[0]!.blocks.find((b): b is PlaceBlock => b.type === "place")!;
    for (const date of extraDays) {
      days.find((s) => s.date === date)!.blocks.push({ ...structuredClone(park), id: 7001 });
    }
    const hours = [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ].map((day) => `${day}: ${day === "Tuesday" ? "Closed" : "9:30 AM – 7:30 PM"}`);
    return { trip, park, detail: { ...park.place, opening_hours: { weekday_text: hours } } };
  }

  it.each(["UTC", "Asia/Singapore", "America/Los_Angeles"])(
    "picks out the hours for each day the place is planned on (%s)",
    async (zone) => {
      vi.stubEnv("TZ", zone);
      const { trip, detail } = pinned("2026-06-02");
      const { ctx } = makeFakeContext(trip, { getPlaceDetails: async () => detail });
      const res = await getPlaceDetails(ctx, { trip_key: "T", place: "Park Güell" });
      expect(res.content[0]!.text).toContain("Planned 2026-06-01, Monday: 9:30 AM – 7:30 PM");
      expect(res.content[0]!.text).toContain("Planned 2026-06-02, Tuesday: Closed");
      vi.unstubAllEnvs();
    },
  );

  it("says when it could only show what was saved earlier", async () => {
    const { trip, park } = pinned();
    const { ctx } = makeFakeContext(trip, {
      getPlaceDetails: async () => Promise.reject(new Error("offline")),
    });
    const res = await getPlaceDetails(ctx, { trip_key: "T", place: park.place.name });
    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toContain("saved when the place was added");
  });

  it("puts a closed place's status first and never shows the raw place_id", () => {
    const text = formatPlaceDetails(
      { ...detail, business_status: "CLOSED_PERMANENTLY", url: "https://maps.google.com/?cid=1" },
      "test",
    );
    expect(text.split("\n")[1]).toBe("Status: CLOSED PERMANENTLY");
    expect(text).toContain("https://maps.google.com/?cid=1");
    expect(text).not.toContain(detail.place_id);
    expect(formatPlaceDetails(detail, "test")).not.toContain(detail.place_id);
  });

  it("gives the same answer every time", async () => {
    const { trip, detail } = pinned("2026-06-02");
    const { ctx } = makeFakeContext(trip, { getPlaceDetails: async () => detail });
    const ask = async () =>
      (await getPlaceDetails(ctx, { trip_key: "T", place: "park guell" })).content;
    const first = await ask();
    for (let i = 0; i < 4; i++) expect(await ask()).toEqual(first);
  });
});
