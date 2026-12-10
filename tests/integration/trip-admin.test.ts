import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext, type AppContext } from "../../src/context.ts";
import { addExpense } from "../../src/tools/add-expense.ts";
import { addFlight } from "../../src/tools/add-flight.ts";
import { addPlace } from "../../src/tools/add-place.ts";
import { budgetSummary } from "../../src/tools/budget-summary.ts";
import { copyTrip } from "../../src/tools/copy-trip.ts";
import { createTrip } from "../../src/tools/create-trip.ts";
import { deleteTrip } from "../../src/tools/delete-trip.ts";
import { exportExpensesCsv } from "../../src/tools/export-expenses-csv.ts";
import { getShareLink } from "../../src/tools/get-share-link.ts";
import { getTravelTimes } from "../../src/tools/get-travel-times.ts";
import { listCollaborators } from "../../src/tools/list-collaborators.ts";
import { removeBooking } from "../../src/tools/remove-booking.ts";
import { restoreTrip } from "../../src/tools/restore-trip.ts";
import { setBudget } from "../../src/tools/set-budget.ts";
import { updateFlight } from "../../src/tools/update-flight.ts";
import { updateTrip } from "../../src/tools/update-trip.ts";

/**
 * Phase F2 tools against the live API on a throwaway trip. Leftovers are
 * titled WANDERDOG_TEST_<timestamp>; delete them by hand if a run crashes.
 */
describe("Trip admin, sharing, budget and flights (live)", () => {
  let ctx: AppContext;
  let tripKey: string | undefined;
  let copyKey: string | undefined;
  const title = `WANDERDOG_TEST_${Date.now()}`;
  const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;
  const ok = (r: { isError?: boolean; content: Array<{ text: string }> }) => {
    if (r.isError) throw new Error(text(r));
    return text(r);
  };

  beforeAll(async () => {
    if (!process.env.WANDERLOG_COOKIE) throw new Error("WANDERLOG_COOKIE must be set");
    ctx = createContext();
    ctx.config.backupDir = await mkdtemp(join(tmpdir(), "wl-it-"));
    ctx.userId = (await ctx.rest.getUser()).id;
    const created = ok(
      await createTrip(ctx, {
        destination: "Bangkok",
        start_date: "2099-02-12",
        end_date: "2099-02-13",
        title,
        privacy: "private",
      }),
    );
    tripKey = /Key: (\w+)/.exec(created)![1]!;
  }, 30_000);

  afterAll(async () => {
    ctx?.pool.closeAll();
    for (const key of [tripKey, copyKey]) {
      if (!key) continue;
      try {
        await ctx.rest.deleteTrip(key);
      } catch {
        // best-effort cleanup
      }
    }
  });

  it("renames the trip and changes privacy", async () => {
    ok(
      await updateTrip(ctx, { trip_key: tripKey!, title: `${title} renamed`, privacy: "friends" }),
    );
    const trip = await ctx.rest.getTrip(tripKey!);
    expect(trip.title).toBe(`${title} renamed`);
    expect(trip.privacy).toBe("friends");
    ok(await updateTrip(ctx, { trip_key: tripKey!, title, privacy: "private" }));
  }, 30_000);

  it("returns share links and lists collaborators", async () => {
    expect(ok(await getShareLink(ctx, { trip_key: tripKey! }))).toMatch(/\/view\/\w+/);
    expect(ok(await listCollaborators(ctx, { trip_key: tripKey! }))).toMatch(/owner, you/);
  }, 30_000);

  it("sets a budget, splits an expense and exports it", async () => {
    ok(await setBudget(ctx, { trip_key: tripKey!, amount: 10000, currency: "THB" }));
    ok(
      await addExpense(ctx, {
        trip_key: tripKey!,
        amount: 400,
        currency: "THB",
        category: "food",
        description: "IT lunch",
        split_with: ["everyone"],
      }),
    );
    expect(ok(await budgetSummary(ctx, { trip_key: tripKey! }))).toMatch(/THB 9,600 left/);
    expect(ok(await exportExpensesCsv(ctx, { trip_key: tripKey! }))).toContain("IT lunch");
  }, 45_000);

  it("measures travel time between two places", async () => {
    for (const place of ["Wat Saket", "Wat Pho"]) {
      ok(await addPlace(ctx, { trip_key: tripKey!, place, day: "day 1" }));
    }
    expect(ok(await getTravelTimes(ctx, { trip_key: tripKey!, day: "day 1" }))).toMatch(/km/);
  }, 60_000);

  it("adds, updates and removes a flight", async () => {
    const added = await addFlight(ctx, {
      trip_key: tripKey!,
      flight_number: "VN601",
      depart_date: "2099-02-12",
      depart_airport: "SGN",
      arrive_airport: "BKK",
      depart_time: "08:35",
      arrive_time: "10:15",
    });
    expect(ok(added)).toMatch(/VN601/);
    ok(
      await updateFlight(ctx, {
        trip_key: tripKey!,
        flight: "VN601",
        confirmation_number: "IT123",
      }),
    );
    const trip = await ctx.rest.getTrip(tripKey!);
    const flights = trip.itinerary.sections.find((s) => s.type === "flights");
    expect(flights?.blocks[0]).toMatchObject({ type: "flight", confirmationNumber: "IT123" });
    ok(await removeBooking(ctx, { trip_key: tripKey!, booking: "VN601" }));
  }, 60_000);

  it("copies, deletes and restores a trip", async () => {
    const copied = ok(await copyTrip(ctx, { trip_key: tripKey!, title: `${title} copy` }));
    copyKey = /key: (\w+)/.exec(copied)![1]!;
    expect((await deleteTrip(ctx, { trip_key: copyKey, confirm_title: "wrong" })).isError).toBe(
      true,
    );
    ok(await deleteTrip(ctx, { trip_key: copyKey, confirm_title: `${title} copy` }));
    await expect(ctx.rest.getTrip(copyKey)).rejects.toThrow();
    ok(await restoreTrip(ctx, { trip_key: copyKey }));
    expect((await ctx.rest.getTrip(copyKey)).title).toBe(`${title} copy`);
  }, 60_000);
});
