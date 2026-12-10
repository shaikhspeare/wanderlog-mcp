import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { resolveBookingRef } from "../../src/resolvers/booking-ref.ts";
import {
  flightInsertOp,
  flightsSectionIndex,
  parseFlightNumber,
  pickAirline,
  pickStop,
} from "../../src/tools/add-flight.ts";
import { addExpense } from "../../src/tools/add-expense.ts";
import { backupTrip } from "../../src/tools/backup-trip.ts";
import { patchObject } from "../../src/tools/bookings-shared.ts";
import { formatBudgetSummary, settleUp, summarizeBudget } from "../../src/tools/budget-summary.ts";
import { resolveMember, resolveSplitWith } from "../../src/tools/collaborators-shared.ts";
import { deleteTrip } from "../../src/tools/delete-trip.ts";
import { dayStops, formatLeg } from "../../src/tools/get-travel-times.ts";
import { removeBooking } from "../../src/tools/remove-booking.ts";
import { buildSetBudgetOps } from "../../src/tools/set-budget.ts";
import { pickEndpointPrediction } from "../../src/tools/shared.ts";
import { updateFlight } from "../../src/tools/update-flight.ts";
import { updateHotel } from "../../src/tools/update-hotel.ts";
import { buildUpdateTripOps, updateTrip } from "../../src/tools/update-trip.ts";
import type { FlightStop, PlaceBlock, Section, TripPlan } from "../../src/types.ts";
import { mixedBlocksTrip } from "../fixtures/mixed-blocks-trip.ts";

const ME = 3656632;
const FRIEND = 4242;

function tripWithFriend(): TripPlan {
  const trip = structuredClone(mixedBlocksTrip);
  trip.contributors = [
    { id: ME, username: "ali1253", name: "Ali Shayk" },
    { id: FRIEND, username: "minh.nguyen", name: "Nguyễn Minh" },
  ];
  return trip;
}

function fakeCtx(
  trip: TripPlan,
  rest: Record<string, unknown> = {},
  config: Record<string, unknown> = {},
) {
  const submitted: Json0Op[][] = [];
  const entry = { snapshot: structuredClone(trip), version: 1, geos: [] };
  const ctx = {
    userId: ME,
    config: { baseUrl: "https://wanderlog.com", ...config },
    rest,
    pool: {
      get: () => ({
        isSubscribed: true,
        version: 1,
        async submit(ops: Json0Op[]) {
          submitted.push(ops);
        },
      }),
    },
    tripCache: {
      get: async () => entry.snapshot,
      getEntry: async () => entry,
      applyLocalOp: (_k: string, ops: Json0Op[]) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
      },
      invalidate: vi.fn(),
    },
  } as unknown as AppContext;
  return { ctx, submitted, entry };
}

describe("update_trip", () => {
  it("builds od/oi ops only for fields that change", () => {
    expect(buildUpdateTripOps({ title: "A", privacy: "private" }, { title: "B" })).toEqual([
      { p: ["title"], od: "A", oi: "B" },
    ]);
    expect(buildUpdateTripOps({ title: "A", privacy: "private" }, { privacy: "private" })).toEqual(
      [],
    );
  });

  it("submits a rename and privacy change together", async () => {
    const { ctx, submitted, entry } = fakeCtx(tripWithFriend());
    const res = await updateTrip(ctx, { trip_key: "k", title: "Japan 2025", privacy: "public" });
    expect(res.isError).toBeUndefined();
    expect(submitted[0]).toHaveLength(2);
    expect(entry.snapshot.title).toBe("Japan 2025");
    expect(entry.snapshot.privacy).toBe("public");
  });

  it("rejects a call with nothing to change", async () => {
    const { ctx } = fakeCtx(tripWithFriend());
    const res = await updateTrip(ctx, { trip_key: "k" });
    expect(res.isError).toBe(true);
  });
});

describe("delete_trip", () => {
  it("refuses when confirm_title does not match and never deletes", async () => {
    const deleteTripRest = vi.fn();
    const { ctx } = fakeCtx(tripWithFriend(), {
      getTrip: async () => tripWithFriend(),
      deleteTrip: deleteTripRest,
    });
    const res = await deleteTrip(ctx, { trip_key: "k", confirm_title: "Trip to Japn" });
    expect(res.isError).toBe(true);
    expect(deleteTripRest).not.toHaveBeenCalled();
  });

  it("refuses to delete a trip owned by someone else", async () => {
    const other = { ...tripWithFriend(), userId: FRIEND };
    const deleteTripRest = vi.fn();
    const { ctx } = fakeCtx(other, { getTrip: async () => other, deleteTrip: deleteTripRest });
    const res = await deleteTrip(ctx, { trip_key: "k", confirm_title: "Trip to Japan" });
    expect(res.content[0]!.text).toMatch(/belongs to another/);
    expect(deleteTripRest).not.toHaveBeenCalled();
  });

  it("backs up before deleting and points to restore", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wl-backup-"));
    const calls: string[] = [];
    const { ctx } = fakeCtx(
      tripWithFriend(),
      {
        getTrip: async () => {
          calls.push("get");
          return tripWithFriend();
        },
        deleteTrip: async () => {
          calls.push("delete");
        },
      },
      { backupDir: dir },
    );
    const res = await deleteTrip(ctx, { trip_key: "k", confirm_title: "  Trip to  Japan " });
    expect(res.isError).toBeUndefined();
    expect(calls).toEqual(["get", "get", "delete"]);
    const path = /Backup saved to (\S+\.json)/.exec(res.content[0]!.text)![1]!;
    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved.tripPlan.title).toBe("Trip to Japan");
    expect(res.content[0]!.text).toContain("wanderlog_restore_trip");
  });
});

describe("backup_trip", () => {
  it("writes the trip as JSON under a per-user folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wl-backup-"));
    const { ctx } = fakeCtx(
      tripWithFriend(),
      { getTrip: async () => tripWithFriend() },
      { backupDir: dir },
    );
    const res = await backupTrip(ctx, { trip_key: "k" });
    expect(res.content[0]!.text).toContain(join(dir, String(ME)));
  });
});

describe("collaborators", () => {
  it("resolves by name ignoring accents, by @username, and 'me'", () => {
    const trip = tripWithFriend();
    expect(resolveMember(trip, "nguyen minh", ME).id).toBe(FRIEND);
    expect(resolveMember(trip, "@ali1253", ME).id).toBe(ME);
    expect(resolveMember(trip, "me", ME).id).toBe(ME);
    expect(() => resolveMember(trip, "Lan", ME)).toThrow(/No collaborator/);
  });

  it("expands 'everyone' to all members", () => {
    expect(resolveSplitWith(tripWithFriend(), ["everyone"], ME).map((m) => m.id)).toEqual([
      ME,
      FRIEND,
    ]);
  });

  it("add_expense records payer and split users", async () => {
    const { ctx, submitted } = fakeCtx(tripWithFriend());
    await addExpense(ctx, {
      trip_key: "k",
      amount: 300,
      currency: "thb",
      category: "food",
      description: "Lunch",
      paid_by: "Minh",
      split_with: ["everyone"],
    });
    const expense = (submitted[0]![0] as { li: Record<string, unknown> }).li;
    expect(expense.paidByUserId).toBe(FRIEND);
    expect(expense.splitWith).toEqual({
      type: "individuals",
      users: [
        { type: "registered", id: ME },
        { type: "registered", id: FRIEND },
      ],
    });
  });
});

describe("budget", () => {
  it("set_budget replaces an existing amount or creates the budget", () => {
    const trip = tripWithFriend();
    trip.itinerary.budget = { amount: { amount: 0, currencyCode: "USD" }, expenses: [] };
    expect(buildSetBudgetOps(trip, 500, "THB")).toEqual([
      {
        p: ["itinerary", "budget", "amount"],
        od: { amount: 0, currencyCode: "USD" },
        oi: { amount: 500, currencyCode: "THB" },
      },
    ]);
    delete trip.itinerary.budget;
    expect(buildSetBudgetOps(trip, 500, "THB")[0]!.p).toEqual(["itinerary", "budget"]);
  });

  it("converts currencies, splits evenly and settles up", () => {
    const trip = tripWithFriend();
    trip.itinerary.budget = {
      amount: { amount: 1000, currencyCode: "THB" },
      expenses: [
        {
          id: 1,
          amount: { amount: 600, currencyCode: "THB" },
          category: "food",
          associatedDate: "2025-11-13",
          paidByUserId: ME,
          splitWith: { type: "individuals", users: [{ id: ME }, { id: FRIEND }] },
        },
        {
          id: 2,
          amount: { amount: 10, currencyCode: "USD" },
          category: "other",
          associatedDate: "2025-11-14",
          paidByUserId: FRIEND,
          splitWith: { type: "individuals", users: [] },
        },
      ],
    };
    const s = summarizeBudget(trip, "THB", { USD: 1, THB: 35 });
    expect(s.total).toBeCloseTo(950);
    expect(s.limit).toBe(1000);
    expect(settleUp(s.balances)).toEqual([{ from: FRIEND, to: ME, amount: 300 }]);
    const text = formatBudgetSummary(trip, s);
    expect(text).toContain("Nguyễn Minh (@minh.nguyen) owes Ali Shayk (@ali1253) THB 300.00");
    expect(text).toContain("THB 50.00 left");
  });
});

describe("booking references", () => {
  const trip = structuredClone(mixedBlocksTrip);

  it("finds a flight by code with or without a space, and by route", () => {
    for (const ref of ["NH890", "nh 890", "the flight", "SYD HND", "flight to Tokyo"]) {
      expect(resolveBookingRef(trip, ref).kind, ref).toBe("flight");
    }
  });

  it("finds the hotel and the train", () => {
    expect(resolveBookingRef(trip, "the hotel").kind).toBe("hotel");
    expect(resolveBookingRef(trip, "Far East Village").kind).toBe("hotel");
    expect(resolveBookingRef(trip, "the train").kind).toBe("transit");
  });

  it("keeps the train/bus/ferry subtype when resolving", () => {
    expect(() => resolveBookingRef(trip, "the bus")).toThrow(/No transit/);
    expect(resolveBookingRef(trip, "the train").block.type).toBe("train");
  });

  it("allows a local arrival time earlier than departure (time zones)", async () => {
    const { ctx, submitted } = fakeCtx(trip);
    const res = await updateFlight(ctx, {
      trip_key: "k",
      flight: "NH890",
      arrive_date: "2025-11-13",
      arrive_time: "10:00",
    });
    expect(res.isError).toBeUndefined();
    expect(submitted).toHaveLength(1);
  });

  it("lists what exists when nothing matches", () => {
    expect(() => resolveBookingRef(trip, "VN601")).toThrow(/NH890/);
  });

  it("patchObject inserts a missing parent whole", () => {
    expect(
      patchObject(["x"], "depart", undefined, { date: "2025-01-01", time: undefined }),
    ).toEqual([{ p: ["x", "depart"], oi: { date: "2025-01-01" } }]);
    expect(patchObject(["x"], "depart", { date: "a" }, { date: "a" })).toEqual([]);
  });

  it("update_hotel changes check-out and validates order", async () => {
    const { ctx, entry } = fakeCtx(trip);
    const ok = await updateHotel(ctx, {
      trip_key: "k",
      hotel: "the hotel",
      check_out: "2025-11-17",
    });
    expect(ok.isError).toBeUndefined();
    const hotels = entry.snapshot.itinerary.sections.find((s) => s.type === "hotels")!;
    expect((hotels.blocks[0] as PlaceBlock).hotel!.checkOut).toBe("2025-11-17");
    const bad = await updateHotel(ctx, {
      trip_key: "k",
      hotel: "the hotel",
      check_out: "2025-11-01",
    });
    expect(bad.isError).toBe(true);
  });

  it("update_flight rejects an arrival before departure", async () => {
    const { ctx, submitted } = fakeCtx(trip);
    const res = await updateFlight(ctx, {
      trip_key: "k",
      flight: "NH890",
      arrive_date: "2025-11-10",
    });
    expect(res.isError).toBe(true);
    expect(submitted).toHaveLength(0);
  });

  it("remove_booking deletes exactly the matched block", async () => {
    const { ctx, submitted } = fakeCtx(trip);
    const res = await removeBooking(ctx, { trip_key: "k", booking: "NH890" });
    expect(res.content[0]!.text).toContain("NH890");
    const op = submitted[0]![0] as { ld: { id: number } };
    expect(op.ld.id).toBe(893453814);
  });
});

describe("add_flight helpers", () => {
  it("parses flight numbers", () => {
    expect(parseFlightNumber("VN601")).toEqual({ code: "VN", number: 601 });
    expect(parseFlightNumber("tg 561")).toEqual({ code: "TG", number: 561 });
    expect(parseFlightNumber("601")).toEqual({ code: undefined, number: 601 });
    expect(() => parseFlightNumber("Vietnam 601")).toThrow();
  });

  it("matches airlines by code or name", () => {
    const airlines = [
      { iata: "VN", name: "Vietnam Airlines" },
      { iata: "VJ", name: "VietJet Air" },
      { iata: "TG", name: "Thai Airways International" },
    ];
    expect(pickAirline(airlines, "vn").iata).toBe("VN");
    expect(pickAirline(airlines, "Thai Airways").iata).toBe("TG");
    expect(() => pickAirline(airlines, "viet")).toThrow(/ambiguous/);
  });

  it("picks the leg of a multi-stop flight", () => {
    const leg = (a: string, b: string): FlightStop => ({
      depart: { type: "depart", airport: { iata: a } },
      arrive: { type: "arrive", airport: { iata: b } },
    });
    const stops = [leg("SGN", "BKK"), leg("BKK", "DEL")];
    expect(pickStop(stops)).toBe(stops[0]);
    expect(pickStop(stops, "bkk")).toBe(stops[1]);
    expect(pickStop(stops, "HAN")).toBeNull();
  });

  it("creates the Flights section before hotels, or appends to it", () => {
    const trip = structuredClone(mixedBlocksTrip);
    expect(flightInsertOp(trip, { id: 1 }).p).toEqual(["itinerary", "sections", 1, "blocks", 1]);
    trip.itinerary.sections = trip.itinerary.sections.filter((s) => s.type !== "flights");
    expect(flightsSectionIndex(trip.itinerary.sections)).toBe(1);
    const op = flightInsertOp(trip, { id: 1 }) as { li: Section };
    expect(op.li.type).toBe("flights");
    expect(op.li.blocks).toHaveLength(1);
  });
});

describe("travel times", () => {
  it("skips a 'Food Court' inside a station unless asked for", () => {
    const p = (main: string) => ({
      description: main,
      place_id: main,
      structured_formatting: { main_text: main },
    });
    const preds = [p("Central Station Food Court"), p("Central Station")];
    expect(pickEndpointPrediction(preds, "Central Station").place_id).toBe("Central Station");
    expect(pickEndpointPrediction(preds, "Central Station food court").place_id).toBe(
      "Central Station Food Court",
    );
  });

  it("starts the day at last night's hotel", () => {
    const { stops } = dayStops(structuredClone(mixedBlocksTrip), "2025-11-15", true);
    expect(stops[0]!.label).toMatch(/\(hotel\)$/);
  });

  it("flags legs that do not fit the gap and overlapping times", () => {
    const block = (start: string, end: string) =>
      ({
        type: "place",
        id: 1,
        place: { name: "x", place_id: "p" },
        startTime: start,
        endTime: end,
      }) as PlaceBlock;
    const info = {
      driving: {
        fromPlaceId: "a",
        toPlaceId: "b",
        travelMode: "driving",
        route: { duration: { value: 1800, text: "30 mins" } },
      },
    };
    const tight = formatLeg(
      {
        from: { label: "A", block: block("08:00", "09:00") },
        to: { label: "B", block: block("09:10", "10:00") },
        info,
      },
      1,
    );
    expect(tight[1]).toMatch(/needs ~30 min but only 10 min/);
    const overlap = formatLeg(
      {
        from: { label: "A", block: block("08:00", "09:30") },
        to: { label: "B", block: block("09:00", "10:00") },
        info,
      },
      1,
    );
    expect(overlap[1]).toMatch(/overlaps/);
  });
});
