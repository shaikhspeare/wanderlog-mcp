import { describe, expect, it } from "vitest";
import type { CacheEntry } from "../../src/cache/trip-cache.ts";
import type { AppContext } from "../../src/context.ts";
import { formatTrip } from "../../src/formatters/trip-summary.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { resolveFlightRef } from "../../src/resolvers/flight-ref.ts";
import { addFlight } from "../../src/tools/add-flight.ts";
import { editFlight } from "../../src/tools/edit-flight.ts";
import type { FlightBlock, TripPlan } from "../../src/types.ts";
import { mixedBlocksTrip } from "../fixtures/mixed-blocks-trip.ts";

function makeFakeContext(trip: TripPlan) {
  const entry: CacheEntry = { snapshot: structuredClone(trip), version: 1, geos: [] };
  const submittedOps: Json0Op[][] = [];
  const client = {
    isSubscribed: true,
    version: 1,
    async submit(ops: Json0Op[]) {
      submittedOps.push(ops);
      this.version += 1;
    },
  };
  const ctx = {
    userId: 42,
    pool: { get: () => client },
    tripCache: {
      getEntry: async () => entry,
      applyLocalOp: (_tripKey: string, ops: Json0Op[]) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
      },
      invalidate: () => {},
    },
  } as unknown as AppContext;
  return { ctx, submittedOps, currentTrip: () => entry.snapshot };
}

function flightsOf(trip: TripPlan): FlightBlock[] {
  const section = trip.itinerary.sections.find((s) => s.type === "flights");
  return (section?.blocks ?? []) as FlightBlock[];
}

function tripWithoutFlights(): TripPlan {
  const trip = structuredClone(mixedBlocksTrip);
  trip.itinerary.sections = trip.itinerary.sections.filter((s) => s.type !== "flights");
  return trip;
}

function flight(id: number, iata: string, number: number, date: string, extra = {}): FlightBlock {
  return {
    id,
    type: "flight",
    flightInfo: { airline: { iata, name: `${iata} Airways` }, number },
    depart: { date, time: "07:45", airport: { iata: "EWR", name: "Newark", cityName: "Newark" } },
    arrive: { date, time: "09:29", airport: { iata: "YYZ", name: "Pearson", cityName: "Toronto" } },
    ...extra,
  };
}

function tripWithFlights(...blocks: FlightBlock[]): TripPlan {
  const trip = tripWithoutFlights();
  trip.itinerary.sections.splice(1, 0, {
    id: 222,
    type: "flights",
    mode: "placeList",
    heading: "Flights",
    date: null,
    blocks,
  });
  return trip;
}

const UA3553 = {
  trip_key: "trip",
  airline: "United Airlines",
  flight_number: "UA 3553",
  depart_airport: "ewr",
  depart_date: "2027-01-28",
  depart_time: "07:45",
  arrive_airport: "YYZ",
  arrive_date: "2027-01-28",
  arrive_time: "09:29",
};

describe("addFlight", () => {
  it("appends to the existing Flights section, reusing known airline/airport metadata", async () => {
    const fake = makeFakeContext(mixedBlocksTrip);

    const result = await addFlight(fake.ctx, {
      trip_key: "trip",
      airline: "nh",
      flight_number: "891",
      depart_airport: "HND",
      depart_date: "2025-11-15",
      depart_time: "21:55",
      arrive_airport: "SYD",
      arrive_date: "2025-11-16",
      arrive_time: "09:20",
      confirmation_number: "XYZ789",
      notes: "Seat 32A",
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("NH 891");
    expect(fake.submittedOps).toHaveLength(1);
    expect(fake.submittedOps[0]![0]!.p).toEqual(["itinerary", "sections", 1, "blocks", 1]);
    const added = flightsOf(fake.currentTrip())[1] as FlightBlock & Record<string, unknown>;
    expect(added).toMatchObject({
      type: "flight",
      flightInfo: { airline: { iata: "NH", name: "ANA (All Nippon Airways)" }, number: 891 },
      depart: {
        date: "2025-11-15",
        time: "21:55",
        airport: { iata: "HND", name: "Haneda Airport", cityName: "Tokyo" },
      },
      arrive: {
        date: "2025-11-16",
        time: "09:20",
        airport: { iata: "SYD", name: "Sydney Airport", cityName: "Sydney" },
      },
      confirmationNumber: "XYZ789",
      addedBy: { type: "user", userId: 42 },
      text: { ops: [{ insert: "Seat 32A\n" }] },
      attachments: [],
    });
    expect("travelerNames" in added).toBe(false);
  });

  it("creates the Flights section after Notes when the trip has none", async () => {
    const fake = makeFakeContext(tripWithoutFlights());

    const result = await addFlight(fake.ctx, UA3553);

    expect(result.isError).toBeUndefined();
    const sections = fake.currentTrip().itinerary.sections;
    expect(sections[1]).toMatchObject({ type: "flights", mode: "placeList", heading: "Flights" });
    const [added] = flightsOf(fake.currentTrip());
    expect(added!.flightInfo).toEqual({
      airline: { iata: "UA", name: "United Airlines" },
      number: 3553,
    });
    expect(added!.depart).toEqual({ date: "2027-01-28", time: "07:45", airport: { iata: "EWR" } });
    expect(added!.arrive!.airport).toEqual({ iata: "YYZ" });
    expect("confirmationNumber" in added!).toBe(false);
  });

  it("accepts a westbound arrival at an earlier local time", async () => {
    const fake = makeFakeContext(mixedBlocksTrip);
    const result = await addFlight(fake.ctx, {
      ...UA3553,
      airline: "QF",
      flight_number: "11",
      depart_airport: "SYD",
      depart_time: "10:00",
      arrive_airport: "LAX",
      arrive_time: "06:00",
    });
    expect(result.isError).toBeUndefined();
  });

  it("rejects an arrival more than a day before departure and mismatched airline codes", async () => {
    const fake = makeFakeContext(mixedBlocksTrip);

    const early = await addFlight(fake.ctx, { ...UA3553, arrive_date: "2027-01-26" });
    expect(early.isError).toBe(true);
    expect(early.content[0]!.text).toContain("more than 24 hours before depart");

    const mismatch = await addFlight(fake.ctx, { ...UA3553, airline: "DL" });
    expect(mismatch.isError).toBe(true);
    expect(mismatch.content[0]!.text).toContain("airline code UA, but airline is DL");

    const badNumber = await addFlight(fake.ctx, { ...UA3553, flight_number: "UA-ABC" });
    expect(badNumber.isError).toBe(true);
    expect(fake.submittedOps).toHaveLength(0);
  });
});

describe("editFlight", () => {
  it("updates times and confirmation number while preserving the rest of the block", async () => {
    const original = flight(700, "UA", 3553, "2027-01-28", {
      confirmationNumber: "OLD123",
      travelerNames: ["Harsh"],
      importedFrom: { source: "email" },
      attachments: [{ id: "a1" }],
    });
    const fake = makeFakeContext(tripWithFlights(original));

    const result = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA3553",
      depart_time: "08:05",
      arrive_time: "09:49",
      confirmation_number: "NEW456",
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("conf. NEW456");
    expect(fake.submittedOps[0]).toEqual([
      { p: ["itinerary", "sections", 1, "blocks", 0, "depart", "time"], oi: "08:05", od: "07:45" },
      { p: ["itinerary", "sections", 1, "blocks", 0, "arrive", "time"], oi: "09:49", od: "09:29" },
      {
        p: ["itinerary", "sections", 1, "blocks", 0, "confirmationNumber"],
        oi: "NEW456",
        od: "OLD123",
      },
    ]);
    const [updated] = flightsOf(fake.currentTrip());
    expect(updated).toEqual({
      ...original,
      depart: { ...original.depart, time: "08:05" },
      arrive: { ...original.arrive, time: "09:49" },
      confirmationNumber: "NEW456",
    });
  });

  it("replaces the airport object and adds notes to a block without text", async () => {
    const fake = makeFakeContext(tripWithFlights(flight(700, "UA", 3553, "2027-01-28")));

    const result = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "ewr-yyz",
      arrive_airport: "yyz",
      depart_airport: "lga",
      notes: "Gate C",
    });

    expect(result.isError).toBeUndefined();
    const [updated] = flightsOf(fake.currentTrip());
    expect(updated!.depart!.airport).toEqual({ iata: "LGA" });
    expect(updated!.arrive!.airport).toEqual({ iata: "YYZ", name: "Pearson", cityName: "Toronto" });
    expect((updated as { text?: unknown }).text).toEqual({ ops: [{ insert: "Gate C\n" }] });
    expect(formatTrip(fake.currentTrip(), "detailed")).toContain("📝 Gate C");
  });

  it("rejects an ambiguous reference without mutating, and resolves refinements", async () => {
    const trip = tripWithFlights(
      flight(701, "UA", 3553, "2027-02-04"),
      flight(700, "UA", 3553, "2027-01-28"),
    );
    const fake = makeFakeContext(trip);

    const ambiguous = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA 3553",
      confirmation_number: "X",
    });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content[0]!.text).toContain('The flight reference "UA 3553" is ambiguous');
    expect(ambiguous.content[0]!.text).toContain("1. UA 3553 EWR → YYZ 2027-01-28 07:45");
    expect(fake.submittedOps).toHaveLength(0);

    const byDate = resolveFlightRef(trip, "UA3553 on 2027-02-04");
    expect(byDate.kind === "unique" && byDate.match.block.id).toBe(701);
    const first = resolveFlightRef(trip, "1st flight");
    expect(first.kind === "unique" && first.match.block.id).toBe(700);
    expect(resolveFlightRef(trip, "the flight").kind).toBe("ambiguous");
  });

  it("reports an unknown flight and validates the merged chronology", async () => {
    const fake = makeFakeContext(tripWithFlights(flight(700, "UA", 3553, "2027-01-28")));

    const unknown = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "DL 1710",
      depart_time: "08:00",
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0]!.text).toContain('No flight matching "DL 1710"');

    const backwards = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA3553",
      arrive_date: "2027-01-26",
    });
    expect(backwards.isError).toBe(true);

    const empty = await editFlight(fake.ctx, { trip_key: "trip", flight: "UA3553" });
    expect(empty.isError).toBe(true);
    expect(fake.submittedOps).toHaveLength(0);
  });

  it("changes only the flight number, keeping the airline and the rest of the block", async () => {
    const original = flight(700, "UA", 3553, "2027-01-28", { confirmationNumber: "ABC123" });
    const fake = makeFakeContext(tripWithFlights(original));

    const result = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA3553",
      flight_number: "UA 3555",
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("UA 3555");
    expect(fake.submittedOps[0]).toEqual([
      { p: ["itinerary", "sections", 1, "blocks", 0, "flightInfo", "number"], oi: 3555, od: 3553 },
    ]);
    const [updated] = flightsOf(fake.currentTrip());
    expect(updated).toEqual({
      ...original,
      flightInfo: { airline: { iata: "UA", name: "UA Airways" }, number: 3555 },
    });

    const bare = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA3555",
      flight_number: "3556",
    });
    expect(bare.isError).toBeUndefined();
    expect(flightsOf(fake.currentTrip())[0]!.flightInfo).toEqual({
      airline: { iata: "UA", name: "UA Airways" },
      number: 3556,
    });
  });

  it("changes the airline, reusing names known from other flights in the trip", async () => {
    const fake = makeFakeContext(
      tripWithFlights(
        flight(700, "UA", 3553, "2027-01-28"),
        flight(701, "DL", 1710, "2027-02-04", {
          flightInfo: { airline: { iata: "DL", name: "Delta Air Lines" }, number: 1710 },
        }),
      ),
    );

    const byName = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "UA3553",
      flight_number: "Delta 1712",
    });
    expect(byName.isError).toBeUndefined();
    expect(fake.submittedOps[0]).toEqual([
      {
        p: ["itinerary", "sections", 1, "blocks", 0, "flightInfo", "airline"],
        oi: { iata: "DL", name: "Delta Air Lines" },
        od: { iata: "UA", name: "UA Airways" },
      },
      { p: ["itinerary", "sections", 1, "blocks", 0, "flightInfo", "number"], oi: 1712, od: 3553 },
    ]);

    const byCode = await editFlight(fake.ctx, {
      trip_key: "trip",
      flight: "DL1712",
      flight_number: "B6 815",
    });
    expect(byCode.isError).toBeUndefined();
    expect(flightsOf(fake.currentTrip())[0]!.flightInfo).toEqual({
      airline: { iata: "B6" },
      number: 815,
    });
    expect(flightsOf(fake.currentTrip())[0]!.depart).toEqual(
      flight(700, "UA", 3553, "2027-01-28").depart,
    );
  });

  it("rejects an unparseable flight number without mutating", async () => {
    const fake = makeFakeContext(tripWithFlights(flight(700, "UA", 3553, "2027-01-28")));

    for (const flight_number of ["United", "UA-ABC", "12345"]) {
      const result = await editFlight(fake.ctx, {
        trip_key: "trip",
        flight: "UA3553",
        flight_number,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("Invalid flight_number");
    }
    expect(fake.submittedOps).toHaveLength(0);
  });
});
