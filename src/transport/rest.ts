import type { Config } from "../config.js";
import {
  WanderlogAuthError,
  WanderlogError,
  WanderlogNetworkError,
  WanderlogNotFoundError,
} from "../errors.js";
import type {
  Geo,
  GeoWithGoodGuides,
  GuidesForGeoResponse,
  LodgingSearchResponse,
  PlaceData,
  PlaceSuggestion,
  TripPlan,
  TripPlanSummary,
  User,
  TripInvite,
  DistanceInfo,
  FlightStop,
  Airline,
  TripResources,
} from "../types.js";

type Envelope<T> = { success?: boolean; messages?: string[]; errTypes?: string[] } & T;

/**
 * Wanderlog answers many application errors with HTTP 200 and
 * `{success:false, messages, errTypes}`.
 */
function assertSuccess(env: Envelope<unknown>, action: string): void {
  if (env.success !== false) return;
  const reason = env.messages?.filter(Boolean).join(" ") || "no reason given";
  const code = env.errTypes?.[0] ?? "request_failed";
  if (code === "tripPlanNotFound") throw new WanderlogNotFoundError("Trip");
  throw new WanderlogError(`${action} failed: ${reason}`, code);
}

const RATE_LIMIT_RETRY_DELAYS_MS = [2_000, 4_000, 8_000];
const MAX_RETRY_AFTER_MS = 30_000;

export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const fallback = RATE_LIMIT_RETRY_DELAYS_MS[attempt] ?? MAX_RETRY_AFTER_MS;
  if (!retryAfter) return fallback;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(retryAfter);
  if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_AFTER_MS);
  return fallback;
}

export class RestClient {
  constructor(private readonly config: Config) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "en",
      Cookie: this.config.cookieHeader,
      Origin: this.config.baseUrl,
      Referer: `${this.config.baseUrl}/`,
      "User-Agent": this.config.userAgent,
      ...extra,
    };
  }

  private async request<T>(
    method: string,
    path: string,
    opts: { body?: unknown; text?: boolean } = {},
  ): Promise<T> {
    const url = `${this.config.baseUrl}${path}`;
    const init: Parameters<typeof fetch>[1] = {
      method,
      headers: this.headers(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    let response: Response;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await fetch(url, init);
      } catch (err) {
        throw new WanderlogNetworkError(
          `Request to ${method} ${path} failed: ${(err as Error).message}`,
        );
      }
      // A 429 is refused before the server acts on it, so resending is safe for writes too.
      if (response.status !== 429 || attempt >= RATE_LIMIT_RETRY_DELAYS_MS.length) break;
      const delay = retryDelayMs(response.headers.get("retry-after"), attempt);
      await new Promise((r) => setTimeout(r, delay));
    }

    if (response.status === 429) {
      throw new WanderlogError(
        `Wanderlog rate limit hit on ${method} ${path}`,
        "rate_limited",
        "Wanderlog is limiting requests. Wait a minute, then retry with fewer changes at once.",
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new WanderlogAuthError();
    }
    if (response.status === 404) {
      throw new WanderlogNotFoundError("Resource", path);
    }
    if (response.status >= 500) {
      throw new WanderlogError(
        `Wanderlog server error ${response.status} on ${path}`,
        "upstream_error",
        "This is a Wanderlog server issue; try again in a moment.",
      );
    }
    if (!response.ok) {
      throw new WanderlogError(
        `Unexpected response ${response.status} on ${method} ${path}`,
        "unexpected_status",
      );
    }

    if (opts.text) return (await response.text()) as T;
    try {
      return (await response.json()) as T;
    } catch (err) {
      throw new WanderlogError(
        `Failed to parse JSON from ${path}: ${(err as Error).message}`,
        "parse_error",
      );
    }
  }

  async getUser(): Promise<User> {
    const env = await this.request<Envelope<{ user?: User }>>("GET", "/api/user");
    if (!env.user || typeof env.user.id !== "number") {
      throw new WanderlogAuthError("No user returned for current session — cookie may be invalid");
    }
    return env.user;
  }

  async listTrips(): Promise<TripPlanSummary[]> {
    const env = await this.request<
      Envelope<{
        ownTripPlans?: TripPlanSummary[];
        friendsTripPlans?: TripPlanSummary[];
        friendsPrivateSharedTripPlans?: TripPlanSummary[];
      }>
    >("GET", "/api/tripPlans/home");

    return [
      ...(env.ownTripPlans ?? []),
      ...(env.friendsPrivateSharedTripPlans ?? []),
      ...(env.friendsTripPlans ?? []),
    ];
  }

  async getTrip(tripKey: string): Promise<TripPlan> {
    const { tripPlan } = await this.getTripWithResources(tripKey);
    return tripPlan;
  }

  async getTripWithResources(tripKey: string): Promise<{ tripPlan: TripPlan; geos: Geo[] }> {
    const env = await this.request<
      Envelope<{
        tripPlan?: TripPlan;
        resources?: { geos?: Geo[] };
      }>
    >(
      "GET",
      `/api/tripPlans/${encodeURIComponent(tripKey)}?clientSchemaVersion=2&registerView=true`,
    );
    if (!env.tripPlan) {
      throw new WanderlogNotFoundError("Trip", tripKey);
    }
    return { tripPlan: env.tripPlan, geos: env.resources?.geos ?? [] };
  }

  async searchPlacesAutocomplete(args: {
    input: string;
    sessionToken: string;
    location: { latitude: number; longitude: number };
    radius: number;
    language?: string;
  }): Promise<PlaceSuggestion[]> {
    const request = {
      input: args.input,
      sessiontoken: args.sessionToken,
      location: args.location,
      radius: args.radius,
      language: args.language ?? this.config.language ?? "en",
    };
    const qs = `request=${encodeURIComponent(JSON.stringify(request))}`;
    const env = await this.request<Envelope<{ data?: PlaceSuggestion[] }>>(
      "GET",
      `/api/placesAPI/autocomplete/v2?${qs}`,
    );
    // The endpoint mixes in entries with no place_id. Callers take the first
    // result, so one of those ahead of a real place became "Place not found".
    return (env.data ?? []).filter((p) => typeof p?.place_id === "string" && p.place_id.length > 0);
  }

  /**
   * Fetch Wanderlog-internal image keys for a place. The UI calls this before
   * inserting a place block and stores the returned keys on `block.imageKeys`.
   * Native apps (iOS/iPadOS) render images strictly from `imageKeys` — without
   * them, the block shows no thumbnail. Returns [] on failure so callers can
   * fall back to inserting the block without images.
   */
  async getPlacePhotos(place: PlaceData): Promise<string[]> {
    try {
      const env = await this.request<Envelope<{ data?: string[] }>>(
        "POST",
        `/api/placePhotos/${encodeURIComponent(place.place_id)}`,
        { body: { place } },
      );
      return Array.isArray(env.data) ? env.data : [];
    } catch {
      return [];
    }
  }

  async getPlaceDetails(
    placeId: string,
    language = this.config.language ?? "en",
  ): Promise<PlaceData> {
    const env = await this.request<Envelope<{ data?: PlaceData }>>(
      "GET",
      `/api/placesAPI/getPlaceDetails/v2?placeId=${encodeURIComponent(placeId)}&language=${language}`,
    );
    if (!env.data) {
      throw new WanderlogNotFoundError("Place", placeId);
    }
    return env.data;
  }

  async geoAutocomplete(query: string): Promise<
    Array<{
      id: number;
      name: string;
      countryName?: string;
      stateName?: string;
      latitude: number;
      longitude: number;
      popularity?: number;
      bounds?: [number, number, number, number];
    }>
  > {
    const env = await this.request<
      Envelope<{
        data?: Array<{
          id: number;
          name: string;
          countryName?: string;
          stateName?: string;
          latitude: number;
          longitude: number;
          popularity?: number;
          bounds?: [number, number, number, number];
        }>;
      }>
    >("GET", `/api/geo/autocomplete/${encodeURIComponent(query)}`);
    return env.data ?? [];
  }

  async listGoodGuides(): Promise<GeoWithGoodGuides[]> {
    const env = await this.request<Envelope<{ data?: GeoWithGoodGuides[] }>>(
      "GET",
      "/api/geo/geosWithGoodGuides",
    );
    return env.data ?? [];
  }

  async getGuidesForGeo(geoId: number): Promise<GuidesForGeoResponse> {
    const env = await this.request<
      Envelope<{ data?: { geoWithGoodGuides?: GuidesForGeoResponse } }>
    >("GET", `/api/tripPlans/browse/guides/${encodeURIComponent(String(geoId))}`);
    const data = env.data?.geoWithGoodGuides;
    if (!data) {
      throw new WanderlogNotFoundError("Guides", String(geoId));
    }
    return data;
  }

  async getGuideContent(viewKey: string): Promise<TripPlan> {
    try {
      const env = await this.request<Envelope<{ tripPlan?: TripPlan }>>(
        "GET",
        `/api/tripPlans/${encodeURIComponent(viewKey)}?clientSchemaVersion=2`,
      );
      if (!env.tripPlan) {
        throw new WanderlogNotFoundError("Guide", viewKey);
      }
      return env.tripPlan;
    } catch (err) {
      if (err instanceof WanderlogNotFoundError) {
        throw new WanderlogNotFoundError("Guide", viewKey);
      }
      throw err;
    }
  }

  async getGeo(geoId: number): Promise<{
    id: number;
    name: string;
    countryName?: string;
    bounds?: [number, number, number, number];
  }> {
    const env = await this.request<
      Envelope<{
        data?: {
          id: number;
          name: string;
          countryName?: string;
          bounds?: [number, number, number, number];
        };
      }>
    >("GET", `/api/geo/${encodeURIComponent(String(geoId))}/clientGeo`);
    if (!env.data) {
      throw new WanderlogNotFoundError("Geo", String(geoId));
    }
    return env.data;
  }

  async searchLodgings(args: {
    geoId: number;
    bounds: [number, number, number, number];
    startDate: string;
    endDate: string;
    adultCount: number;
    roomCount: number;
    childrenAges: number[];
    sortBy: "ratings" | "price_low_to_high" | "price_high_to_low" | "deals";
    filters?: {
      priceRange?: [number, number] | null;
      hotelClasses?: number[] | null;
      minGuestRating?: number | null;
      propertyTypes?: {
        lodgingTypes?: string[] | null;
        accommodationTypes?: string[] | null;
      };
      hotelOrVacationRental?: "hotel" | "rental" | "both";
      amenities?: string[] | null;
      minBedsInRoom?: number | null;
      propertyName?: string;
      vacationRentalFilters?: { amenities?: string[] };
    };
    sources?: string[];
  }): Promise<LodgingSearchResponse> {
    const body = {
      geoId: args.geoId,
      bounds: args.bounds,
      dates: { startDate: args.startDate, endDate: args.endDate },
      guests: {
        adultCount: args.adultCount,
        roomCount: args.roomCount,
        childrenAges: args.childrenAges,
      },
      sortBy: args.sortBy,
      filters: {
        priceRange: args.filters?.priceRange ?? null,
        hotelClasses: args.filters?.hotelClasses ?? null,
        minGuestRating: args.filters?.minGuestRating ?? null,
        propertyTypes: {
          lodgingTypes: args.filters?.propertyTypes?.lodgingTypes ?? null,
          accommodationTypes: args.filters?.propertyTypes?.accommodationTypes ?? null,
        },
        hotelOrVacationRental: args.filters?.hotelOrVacationRental ?? "both",
        amenities: args.filters?.amenities ?? null,
        minBedsInRoom: args.filters?.minBedsInRoom ?? null,
        propertyName: args.filters?.propertyName ?? "",
        vacationRentalFilters: {
          amenities: args.filters?.vacationRentalFilters?.amenities ?? [],
        },
      },
      sources: args.sources ?? ["airbnb", "expedia", "google", "kayak"],
    };
    const env = await this.request<Envelope<{ data?: LodgingSearchResponse }>>(
      "POST",
      "/api/lodging/searchLodgings",
      { body },
    );
    return env.data ?? { isComplete: true, offers: [] };
  }

  async createTrip(args: {
    geoIds: number[];
    startDate: string;
    endDate: string;
    title?: string | null;
    privacy?: "private" | "friends" | "public";
  }): Promise<{ key: string; viewKey: string; id: number; title: string }> {
    const env = await this.request<
      Envelope<{
        data?: { key: string; viewKey: string; id: number; title: string };
      }>
    >("POST", "/api/tripPlans", {
      body: {
        geoIds: args.geoIds,
        initialMapsPlaceIds: [],
        initialEmailId: null,
        type: "plan",
        startDate: args.startDate,
        endDate: args.endDate,
        privacy: args.privacy ?? "private",
        isMapEmbed: false,
        title: args.title ?? null,
        language: this.config.language ?? "en",
      },
    });
    if (!env.data) {
      throw new WanderlogError("Trip creation returned no data", "create_failed");
    }
    return env.data;
  }

  async setCurrencyPreference(currency: string): Promise<void> {
    await this.request<Envelope<unknown>>("POST", "/api/sessionStore", {
      body: { key: "currencyPreference", value: currency },
    });
  }

  async copyTrip(
    tripKey: string,
  ): Promise<{ key: string; viewKey: string; id: number; title: string }> {
    const env = await this.request<
      Envelope<{ data?: { key: string; viewKey: string; id: number; title: string } }>
    >("POST", `/api/tripPlans/copy/${encodeURIComponent(tripKey)}`, { body: {} });
    assertSuccess(env, "Copying the trip");
    if (!env.data?.key) throw new WanderlogError("Trip copy returned no data", "copy_failed");
    return env.data;
  }

  async restoreTrip(tripKey: string): Promise<void> {
    const env = await this.request<Envelope<{}>>(
      "POST",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/restore`,
      { body: {} },
    );
    assertSuccess(env, "Restoring the trip");
  }

  /**
   * Returns a read-only share key. Wanderlog keeps one key per permission
   * combination, so repeated calls with the same flags return the same key.
   */
  async getViewShareKey(
    tripKey: string,
    permissions: { showNotes: boolean; showReservations: boolean },
  ): Promise<string> {
    const env = await this.request<Envelope<{ data?: string }>>(
      "POST",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/shareKey`,
      { body: { permissions } },
    );
    assertSuccess(env, "Creating the share link");
    if (typeof env.data !== "string" || !env.data) {
      throw new WanderlogError("Share link request returned no key", "share_key_failed");
    }
    return env.data;
  }

  async listInvites(tripKey: string): Promise<TripInvite[]> {
    const env = await this.request<Envelope<{ data?: TripInvite[] }>>(
      "GET",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/invites`,
    );
    assertSuccess(env, "Listing invites");
    return Array.isArray(env.data) ? env.data : [];
  }

  async sendInvites(tripKey: string, emails: string[], message: string): Promise<void> {
    const env = await this.request<Envelope<{}>>(
      "POST",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/invite`,
      { body: { invitees: emails, message } },
    );
    assertSuccess(env, "Sending invites");
  }

  async removeCollaborator(tripKey: string, userId: number): Promise<void> {
    const env = await this.request<Envelope<{}>>(
      "DELETE",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/collaborator`,
      { body: { userId } },
    );
    assertSuccess(env, "Removing the collaborator");
  }

  async getExpensesCsv(tripKey: string): Promise<string> {
    return this.request<string>(
      "GET",
      `/api/tripPlans/${encodeURIComponent(tripKey)}/expensesAsCSV`,
      { text: true },
    );
  }

  /** The side data the trip page loads with a trip: exchange rates and cached routes. */
  async getTripResources(tripKey: string): Promise<TripResources> {
    const env = await this.request<Envelope<{ resources?: TripResources }>>(
      "GET",
      `/api/tripPlans/${encodeURIComponent(tripKey)}?clientSchemaVersion=2`,
    );
    assertSuccess(env, "Loading the trip");
    return env.resources ?? {};
  }

  /** Driving, transit and walking routes between two Google places. */
  async getDistanceInfo(fromPlaceId: string, toPlaceId: string): Promise<DistanceInfo> {
    const data = JSON.stringify({ fromPlace: { id: fromPlaceId }, toPlace: { id: toPlaceId } });
    const env = await this.request<Envelope<{ data?: DistanceInfo }>>(
      "GET",
      `/api/directions/allDistanceInfoForPlace/v2?data=${encodeURIComponent(data)}`,
    );
    assertSuccess(env, "Looking up travel times");
    return env.data ?? {};
  }

  async getFlightStops(args: {
    airlineIata: string;
    flightNumber: number;
    departDate: string;
  }): Promise<FlightStop[]> {
    const qs = new URLSearchParams({
      airlineIata: args.airlineIata,
      flightNumber: String(args.flightNumber),
      departDate: args.departDate,
    });
    const env = await this.request<Envelope<{ data?: FlightStop[] }>>(
      "GET",
      `/api/flights/flightStops?${qs.toString()}`,
    );
    if (env.success === false) return [];
    return Array.isArray(env.data) ? env.data : [];
  }

  async listAirlines(): Promise<Airline[]> {
    const env = await this.request<Envelope<{ data?: Airline[] }>>(
      "GET",
      "/api/flights/allAirlines",
    );
    return Array.isArray(env.data) ? env.data : [];
  }

  async deleteTrip(tripKey: string): Promise<void> {
    await this.request<Envelope<{}>>("DELETE", `/api/tripPlans/${encodeURIComponent(tripKey)}`);
  }
}
