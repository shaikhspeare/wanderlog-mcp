import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WanderlogAuthError,
  WanderlogError,
  WanderlogNetworkError,
  WanderlogNotFoundError,
} from "../../src/errors.ts";
import { RestClient } from "../../src/transport/rest.ts";
import type { PlaceData } from "../../src/types.ts";

const BASE_URL = "https://wanderlog.test";

const fetchSpy = vi.fn<typeof fetch>();
const client = new RestClient({
  cookieHeader: "connect.sid=test",
  baseUrl: BASE_URL,
  wsBaseUrl: "wss://wanderlog.test",
  userAgent: "wanderdog-test",
});

function respondWith(body: unknown, status = 200): void {
  fetchSpy.mockResolvedValueOnce(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function lastRequest() {
  const [url, init] = fetchSpy.mock.lastCall!;
  const headers = init!.headers as Record<string, string>;
  return {
    path: String(url).slice(BASE_URL.length),
    method: init!.method,
    headers,
    body: init!.body === undefined ? undefined : JSON.parse(init!.body as string),
  };
}

beforeEach(() => {
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RestClient requests", () => {
  it("sends the session cookie and browser-like headers", async () => {
    respondWith({ success: true, user: { id: 1 } });
    await client.getUser();

    const { path, method, headers, body } = lastRequest();
    expect(method).toBe("GET");
    expect(path).toBe("/api/user");
    expect(headers).toEqual({
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "en",
      Cookie: "connect.sid=test",
      Origin: BASE_URL,
      Referer: `${BASE_URL}/`,
      "User-Agent": "wanderdog-test",
    });
    expect(body).toBeUndefined();
  });

  it("sends a JSON body with a JSON content type", async () => {
    respondWith({ success: true });
    await client.setCurrencyPreference("THB");

    const { path, method, headers, body } = lastRequest();
    expect(method).toBe("POST");
    expect(path).toBe("/api/sessionStore");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(body).toEqual({ key: "currencyPreference", value: "THB" });
  });

  it.each([
    [401, "auth_expired", WanderlogAuthError],
    [403, "auth_expired", WanderlogAuthError],
    [404, "not_found", WanderlogNotFoundError],
    [500, "upstream_error", WanderlogError],
    [503, "upstream_error", WanderlogError],
    [429, "unexpected_status", WanderlogError],
  ])("maps HTTP %i to a %s error", async (status, code, errorClass) => {
    respondWith({ success: false }, status);
    const error = await client.listTrips().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(errorClass);
    expect(error).toMatchObject({ code });
  });

  it("reports a network failure with the method and path", async () => {
    fetchSpy.mockRejectedValueOnce(new Error("ECONNRESET"));
    const error = await client.listTrips().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(WanderlogNetworkError);
    expect((error as Error).message).toBe("Request to GET /api/tripPlans/home failed: ECONNRESET");
  });

  it("reports a body that isn't JSON as a parse error", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("<html>maintenance</html>"));
    await expect(client.listTrips()).rejects.toMatchObject({ code: "parse_error" });
  });
});

describe("RestClient.getUser", () => {
  it("returns the signed-in user", async () => {
    respondWith({ success: true, user: { id: 42, username: "traveller" } });
    await expect(client.getUser()).resolves.toEqual({ id: 42, username: "traveller" });
  });

  it.each([{}, { user: {} }, { user: { id: "42" } }])(
    "treats %j as an invalid session",
    async (envelope) => {
      respondWith({ success: true, ...envelope });
      await expect(client.getUser()).rejects.toBeInstanceOf(WanderlogAuthError);
    },
  );
});

describe("RestClient.listTrips", () => {
  it("lists own trips, then privately shared trips, then friends' trips", async () => {
    respondWith({
      success: true,
      ownTripPlans: [{ key: "own" }],
      friendsTripPlans: [{ key: "friend" }],
      friendsPrivateSharedTripPlans: [{ key: "shared" }],
    });
    const trips = await client.listTrips();
    expect(trips.map((t) => t.key)).toEqual(["own", "shared", "friend"]);
  });

  it("returns an empty list when the account has no trips", async () => {
    respondWith({ success: true });
    await expect(client.listTrips()).resolves.toEqual([]);
  });
});

describe("RestClient.getTripWithResources", () => {
  it("returns the trip and its geos", async () => {
    respondWith({ success: true, tripPlan: { key: "a b" }, resources: { geos: [{ id: 7 }] } });
    await expect(client.getTripWithResources("a b")).resolves.toEqual({
      tripPlan: { key: "a b" },
      geos: [{ id: 7 }],
    });
    expect(lastRequest().path).toBe("/api/tripPlans/a%20b?clientSchemaVersion=2&registerView=true");
  });

  it("defaults to no geos", async () => {
    respondWith({ success: true, tripPlan: { key: "k" } });
    await expect(client.getTripWithResources("k")).resolves.toEqual({
      tripPlan: { key: "k" },
      geos: [],
    });
  });

  it("treats a response without a trip as not found", async () => {
    respondWith({ success: true });
    await expect(client.getTripWithResources("k")).rejects.toThrow("Trip 'k' not found");
  });

  it("returns just the trip from getTrip", async () => {
    respondWith({ success: true, tripPlan: { key: "k" } });
    await expect(client.getTrip("k")).resolves.toEqual({ key: "k" });
  });
});

describe("RestClient.searchPlacesAutocomplete", () => {
  function search(data: unknown, language?: string) {
    respondWith({ success: true, data });
    return client.searchPlacesAutocomplete({
      input: "queenstown gardens",
      sessionToken: "session",
      location: { latitude: -45.0312, longitude: 168.6626 },
      radius: 15000,
      language,
    });
  }

  const sentRequest = () =>
    JSON.parse(new URL(BASE_URL + lastRequest().path).searchParams.get("request")!);

  it("sends the query as an encoded request object, in English by default", async () => {
    await search([]);
    expect(sentRequest()).toEqual({
      input: "queenstown gardens",
      sessiontoken: "session",
      location: { latitude: -45.0312, longitude: 168.6626 },
      radius: 15000,
      language: "en",
    });
  });

  it("searches in the language it is given", async () => {
    await search([], "th");
    expect(sentRequest().language).toBe("th");
  });

  it("drops an entry with no place_id so the first result is a real place", async () => {
    const predictions = await search([
      {},
      { description: "Queenstown Gardens", place_id: "ChIJgardens" },
    ]);
    expect(predictions.map((p) => p.place_id)).toEqual(["ChIJgardens"]);
  });

  it("drops entries whose place_id is empty or not a string", async () => {
    const predictions = await search([
      { description: "empty", place_id: "" },
      { description: "number", place_id: 42 },
      { description: "null", place_id: null },
      { description: "ok", place_id: "ChIJok" },
    ]);
    expect(predictions.map((p) => p.place_id)).toEqual(["ChIJok"]);
  });

  it("keeps usable results in their original order", async () => {
    const predictions = await search([
      { description: "A", place_id: "a" },
      { description: "junk" },
      { description: "B", place_id: "b" },
    ]);
    expect(predictions.map((p) => p.place_id)).toEqual(["a", "b"]);
  });

  it("returns an empty list when nothing usable comes back", async () => {
    expect(await search([{}, { description: "no id" }])).toEqual([]);
    expect(await search(undefined)).toEqual([]);
  });
});

describe("RestClient.getPlacePhotos", () => {
  const place = { place_id: "ChIJ/x" } as PlaceData;

  it("posts the place and returns its image keys", async () => {
    respondWith({ success: true, data: ["img1", "img2"] });
    await expect(client.getPlacePhotos(place)).resolves.toEqual(["img1", "img2"]);
    expect(lastRequest()).toMatchObject({
      method: "POST",
      path: "/api/placePhotos/ChIJ%2Fx",
      body: { place },
    });
  });

  it("ignores image data that isn't a list", async () => {
    respondWith({ success: true, data: "unexpected" });
    await expect(client.getPlacePhotos(place)).resolves.toEqual([]);
  });

  it("returns no keys instead of failing, so the place is still added", async () => {
    respondWith({}, 500);
    await expect(client.getPlacePhotos(place)).resolves.toEqual([]);
  });
});

describe("RestClient.getPlaceDetails", () => {
  it("fetches details in the requested language", async () => {
    respondWith({ success: true, data: { place_id: "p1", name: "Wat Pho" } });
    await expect(client.getPlaceDetails("p1", "th")).resolves.toMatchObject({ name: "Wat Pho" });
    expect(lastRequest().path).toBe("/api/placesAPI/getPlaceDetails/v2?placeId=p1&language=th");
  });

  it("defaults to English", async () => {
    respondWith({ success: true, data: { place_id: "p1" } });
    await client.getPlaceDetails("p1");
    expect(lastRequest().path).toMatch(/&language=en$/);
  });

  it("treats a response without details as not found", async () => {
    respondWith({ success: true });
    await expect(client.getPlaceDetails("p1")).rejects.toThrow("Place 'p1' not found");
  });
});

describe("RestClient geo and guide lookups", () => {
  it.each([
    [
      "geoAutocomplete",
      () => client.geoAutocomplete("Hà Nội"),
      "/api/geo/autocomplete/H%C3%A0%20N%E1%BB%99i",
    ],
    ["listGoodGuides", () => client.listGoodGuides(), "/api/geo/geosWithGoodGuides"],
  ])("%s returns the list, or an empty one", async (_name, call, path) => {
    respondWith({ success: true, data: [{ id: 1 }] });
    await expect(call()).resolves.toEqual([{ id: 1 }]);
    expect(lastRequest().path).toBe(path);

    respondWith({ success: true });
    await expect(call()).resolves.toEqual([]);
  });

  it("returns the guides for a geo", async () => {
    respondWith({ success: true, data: { geoWithGoodGuides: { geo: { id: 9 }, guides: [] } } });
    await expect(client.getGuidesForGeo(9)).resolves.toEqual({ geo: { id: 9 }, guides: [] });
    expect(lastRequest().path).toBe("/api/tripPlans/browse/guides/9");
  });

  it("treats a geo without guides as not found", async () => {
    respondWith({ success: true, data: {} });
    await expect(client.getGuidesForGeo(9)).rejects.toThrow("Guides '9' not found");
  });

  it("returns a geo", async () => {
    respondWith({ success: true, data: { id: 9, name: "Bangkok" } });
    await expect(client.getGeo(9)).resolves.toEqual({ id: 9, name: "Bangkok" });
    expect(lastRequest().path).toBe("/api/geo/9/clientGeo");
  });

  it("treats a missing geo as not found", async () => {
    respondWith({ success: true });
    await expect(client.getGeo(9)).rejects.toThrow("Geo '9' not found");
  });
});

describe("RestClient.getGuideContent", () => {
  it("returns the guide's trip plan", async () => {
    respondWith({ success: true, tripPlan: { key: "guide" } });
    await expect(client.getGuideContent("view1")).resolves.toEqual({ key: "guide" });
    expect(lastRequest().path).toBe("/api/tripPlans/view1?clientSchemaVersion=2");
  });

  it.each([
    ["a response without a trip", () => respondWith({ success: true })],
    ["an HTTP 404", () => respondWith({}, 404)],
  ])("reports %s as a missing guide", async (_case, arrange) => {
    arrange();
    await expect(client.getGuideContent("view1")).rejects.toThrow("Guide 'view1' not found");
  });

  it("passes other failures through unchanged", async () => {
    respondWith({}, 401);
    await expect(client.getGuideContent("view1")).rejects.toBeInstanceOf(WanderlogAuthError);
  });
});

describe("RestClient.searchLodgings", () => {
  const search = {
    geoId: 9,
    bounds: [1, 2, 3, 4] as [number, number, number, number],
    startDate: "2027-01-06",
    endDate: "2027-01-08",
    adultCount: 2,
    roomCount: 1,
    childrenAges: [],
    sortBy: "ratings" as const,
  };

  it("fills every unset filter with Wanderlog's defaults", async () => {
    respondWith({ success: true, data: { isComplete: true, offers: [{ id: "o1" }] } });
    await expect(client.searchLodgings(search)).resolves.toEqual({
      isComplete: true,
      offers: [{ id: "o1" }],
    });
    expect(lastRequest().body).toEqual({
      geoId: 9,
      bounds: [1, 2, 3, 4],
      dates: { startDate: "2027-01-06", endDate: "2027-01-08" },
      guests: { adultCount: 2, roomCount: 1, childrenAges: [] },
      sortBy: "ratings",
      filters: {
        priceRange: null,
        hotelClasses: null,
        minGuestRating: null,
        propertyTypes: { lodgingTypes: null, accommodationTypes: null },
        hotelOrVacationRental: "both",
        amenities: null,
        minBedsInRoom: null,
        propertyName: "",
        vacationRentalFilters: { amenities: [] },
      },
      sources: ["airbnb", "expedia", "google", "kayak"],
    });
  });

  it("sends the filters and sources it is given", async () => {
    respondWith({ success: true, data: { isComplete: true, offers: [] } });
    const filters = {
      priceRange: [50, 150] as [number, number],
      hotelClasses: [4, 5],
      minGuestRating: 8,
      propertyTypes: { lodgingTypes: ["hotel"], accommodationTypes: ["room"] },
      hotelOrVacationRental: "hotel" as const,
      amenities: ["pool"],
      minBedsInRoom: 2,
      propertyName: "Riverside",
      vacationRentalFilters: { amenities: ["wifi"] },
    };
    await client.searchLodgings({ ...search, filters, sources: ["google"] });
    expect(lastRequest().body).toMatchObject({ filters, sources: ["google"] });
  });

  it("returns a finished, empty search when there is no data", async () => {
    respondWith({ success: true });
    await expect(client.searchLodgings(search)).resolves.toEqual({ isComplete: true, offers: [] });
  });
});

describe("RestClient.createTrip", () => {
  const created = { key: "k", viewKey: "v", id: 1, title: "Trip to Hanoi" };

  it("creates a private, untitled trip by default", async () => {
    respondWith({ success: true, data: created });
    await expect(
      client.createTrip({ geoIds: [9], startDate: "2027-01-06", endDate: "2027-01-08" }),
    ).resolves.toEqual(created);
    expect(lastRequest()).toMatchObject({ method: "POST", path: "/api/tripPlans" });
    expect(lastRequest().body).toEqual({
      geoIds: [9],
      initialMapsPlaceIds: [],
      initialEmailId: null,
      type: "plan",
      startDate: "2027-01-06",
      endDate: "2027-01-08",
      privacy: "private",
      isMapEmbed: false,
      title: null,
      language: "en",
    });
  });

  it("sends the title and privacy it is given", async () => {
    respondWith({ success: true, data: created });
    await client.createTrip({
      geoIds: [9],
      startDate: "2027-01-06",
      endDate: "2027-01-08",
      title: "Trip to Hanoi",
      privacy: "friends",
    });
    expect(lastRequest().body).toMatchObject({ title: "Trip to Hanoi", privacy: "friends" });
  });

  it("fails when Wanderlog returns no trip", async () => {
    respondWith({ success: true });
    await expect(
      client.createTrip({ geoIds: [9], startDate: "2027-01-06", endDate: "2027-01-08" }),
    ).rejects.toMatchObject({ code: "create_failed" });
  });
});

describe("RestClient.deleteTrip", () => {
  it("deletes the trip by key", async () => {
    respondWith({ success: true });
    await client.deleteTrip("a/b");
    expect(lastRequest()).toMatchObject({ method: "DELETE", path: "/api/tripPlans/a%2Fb" });
  });
});
