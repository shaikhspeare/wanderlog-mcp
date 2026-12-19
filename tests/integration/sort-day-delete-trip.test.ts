import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext, type AppContext } from "../../src/context.ts";
import { addNote } from "../../src/tools/add-note.ts";
import { addPlace } from "../../src/tools/add-place.ts";
import { createTrip } from "../../src/tools/create-trip.ts";
import { deleteTrip } from "../../src/tools/delete-trip.ts";
import { sortDay } from "../../src/tools/sort-day.ts";

/**
 * Live round trip for sort_day and delete_trip on a throwaway trip. delete_trip is itself the
 * cleanup; afterAll only deletes the trip if the test failed before that point. A stray trip
 * shows up as "WANDERDOG_TEST_<timestamp>" on wanderlog.com.
 */
describe("sort_day and delete_trip (live round-trip)", () => {
  let ctx: AppContext;
  let tripKey: string | undefined;
  const title = `WANDERDOG_TEST_${Date.now()}`;

  beforeAll(async () => {
    if (!process.env.WANDERLOG_COOKIE) {
      throw new Error("WANDERLOG_COOKIE must be set");
    }
    ctx = createContext();
    const user = await ctx.rest.getUser();
    ctx.userId = user.id;

    const created = await createTrip(ctx, {
      destination: "Lisbon",
      start_date: "2099-01-01",
      end_date: "2099-01-02",
      title,
      privacy: "private",
    });
    const keyMatch = /Key: (\w+)/.exec(created.content[0]!.text);
    if (created.isError || !keyMatch) {
      throw new Error(`create_trip failed: ${created.content[0]!.text}`);
    }
    tripKey = keyMatch[1]!;
  }, 30_000);

  afterAll(async () => {
    ctx?.pool.closeAll();
    if (tripKey) {
      try {
        await ctx.rest.deleteTrip(tripKey);
      } catch {
        // best-effort cleanup
      }
    }
  });

  async function dayOneBlocks() {
    const trip = await ctx.rest.getTrip(tripKey!);
    const day = trip.itinerary.sections.find(
      (s) => s.mode === "dayPlan" && s.date === "2099-01-01",
    );
    return day?.blocks ?? [];
  }

  it("sorts timed stops and leaves the day note at the top", async () => {
    const noteResult = await addNote(ctx, {
      trip_key: tripKey!,
      text: "Day note pinned at the top",
      day: "day 1",
    });
    if (noteResult.isError) throw new Error(noteResult.content[0]!.text);

    for (const [place, start_time, end_time] of [
      ["Castelo de São Jorge", "15:00", "16:30"],
      ["Time Out Market Lisboa", "12:00", "13:00"],
      ["Pastéis de Belém", "08:30", "09:00"],
    ] as const) {
      const result = await addPlace(ctx, {
        trip_key: tripKey!,
        place,
        day: "day 1",
        start_time,
        end_time,
      });
      if (result.isError) throw new Error(`add_place ${place}: ${result.content[0]!.text}`);
    }

    const result = await sortDay(ctx, { trip_key: tripKey!, day: "day 1" });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Sorted day 2099-01-01");

    const blocks = await dayOneBlocks();
    expect(blocks[0]?.type).toBe("note");
    const times = blocks
      .slice(1)
      .map((block) => (block as { startTime?: string }).startTime ?? null);
    expect(times).toEqual(["08:30", "12:00", "15:00"]);

    const again = await sortDay(ctx, { trip_key: tripKey!, day: "day 1" });
    expect(again.content[0]!.text).toContain("already in chronological order");
  }, 90_000);

  it("refuses a wrong confirm_title, then deletes the trip", async () => {
    const refused = await deleteTrip(ctx, { trip_key: tripKey!, confirm_title: `${title}_typo` });
    expect(refused.isError).toBe(true);
    await expect(ctx.rest.getTrip(tripKey!)).resolves.toBeDefined();

    const deleted = await deleteTrip(ctx, { trip_key: tripKey!, confirm_title: title });
    expect(deleted.isError).toBeUndefined();
    const deletedKey = tripKey!;
    tripKey = undefined;
    await expect(ctx.rest.getTrip(deletedKey)).rejects.toThrow();
  }, 30_000);
});
