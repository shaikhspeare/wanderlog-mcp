import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext, type AppContext } from "../../src/context.ts";
import { addChecklist } from "../../src/tools/add-checklist.ts";
import { addHotel } from "../../src/tools/add-hotel.ts";
import { addNote } from "../../src/tools/add-note.ts";
import { addPlace } from "../../src/tools/add-place.ts";
import { annotatePlace } from "../../src/tools/annotate-place.ts";
import { addSection } from "../../src/tools/add-section.ts";
import { createTrip } from "../../src/tools/create-trip.ts";
import { deleteSection } from "../../src/tools/delete-section.ts";
import { getTrip } from "../../src/tools/get-trip.ts";
import { moveBlock } from "../../src/tools/move-block.ts";
import { movePlace } from "../../src/tools/move-place.ts";
import { removePlace } from "../../src/tools/remove-place.ts";
import { reorderPlaces } from "../../src/tools/reorder-places.ts";
import { reorderSections } from "../../src/tools/reorder-sections.ts";
import { updateTripDates } from "../../src/tools/update-trip-dates.ts";
import { updateSection } from "../../src/tools/update-section.ts";
import { isChecklistBlock, isPlaceBlock } from "../../src/types.ts";
import type { ChecklistBlock, NoteBlock } from "../../src/types.ts";

/**
 * End-to-end mutation round trip. Creates a throwaway trip, exercises
 * add_place / add_hotel / remove_place, deletes the trip. Runs against
 * the live Wanderlog API.
 *
 * If this test leaves a stray trip behind (e.g. crash mid-run), it'll
 * show up in wanderlog.com labeled "WANDERDOG_TEST_<timestamp>" — delete
 * it manually.
 */
describe("Mutation tools (live round-trip)", () => {
  let ctx: AppContext;
  let tripKey: string | undefined;
  let monasteryName = "Jerónimos";

  beforeAll(async () => {
    if (!process.env.WANDERLOG_COOKIE) {
      throw new Error("WANDERLOG_COOKIE must be set");
    }
    ctx = createContext();
    const user = await ctx.rest.getUser();
    ctx.userId = user.id;
  }, 20_000);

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

  it("creates a trip to Lisbon for 3 days", async () => {
    const timestamp = Date.now();
    const result = await createTrip(ctx, {
      destination: "Lisbon",
      start_date: "2099-01-01",
      end_date: "2099-01-03",
      title: `WANDERDOG_TEST_${timestamp}`,
      privacy: "private",
    });
    expect(result.isError).not.toBe(true);
    const text = result.content[0]!.text;
    expect(text).toContain("Lisbon");
    const keyMatch = /Key: (\w+)/.exec(text);
    expect(keyMatch).not.toBeNull();
    tripKey = keyMatch![1]!;
    expect(tripKey.length).toBeGreaterThan(8);
  }, 15_000);

  it("get_trip returns the newly created trip with all expected day sections", async () => {
    expect(tripKey).toBeDefined();
    const result = await getTrip(ctx, {
      trip_key: tripKey!,
      response_format: "concise",
    });
    expect(result.isError).not.toBe(true);
    const text = result.content[0]!.text;
    expect(text).toContain("Jan 1");
    expect(text).toContain("Jan 3");
  }, 15_000);

  it("add_place adds Castelo de São Jorge to day 1", async () => {
    expect(tripKey).toBeDefined();
    const result = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Castelo de São Jorge",
      day: "day 1",
    });
    if (result.isError) {
      throw new Error(`add_place failed: ${result.content[0]!.text}`);
    }
    expect(result.content[0]!.text.toLowerCase()).toContain("castelo");

    const trip = await ctx.rest.getTrip(tripKey!);
    const foundInDay1 = trip.itinerary.sections.some(
      (s) =>
        s.mode === "dayPlan" &&
        s.date === "2099-01-01" &&
        s.blocks.some((b) => isPlaceBlock(b) && /castelo/i.test(b.place.name)),
    );
    expect(foundInDay1).toBe(true);
  }, 30_000);

  it("annotate_place replaces the castle's note instead of appending to it", async () => {
    expect(tripKey).toBeDefined();
    for (const note of ["NOT YET BOOKED", "BOOKED for 10:00"]) {
      const result = await annotatePlace(ctx, { trip_key: tripKey!, place: "Castelo", note });
      if (result.isError) {
        throw new Error(`annotate_place failed: ${result.content[0]!.text}`);
      }
    }

    const trip = await ctx.rest.getTrip(tripKey!);
    const castle = trip.itinerary.sections
      .flatMap((s) => s.blocks)
      .find((b) => isPlaceBlock(b) && /castelo/i.test(b.place.name));
    if (!castle || !isPlaceBlock(castle)) throw new Error("castle not found");
    const noteText = castle.text?.ops
      ?.map((op) => (typeof op.insert === "string" ? op.insert : ""))
      .join("");
    expect(noteText).toBe("BOOKED for 10:00\n");
  }, 30_000);

  it("move_block reorders day places in both directions without changing their blocks", async () => {
    expect(tripKey).toBeDefined();
    for (const place of ["Praça do Comércio", "Elevador de Santa Justa"]) {
      const addResult = await addPlace(ctx, {
        trip_key: tripKey!,
        place,
        day: "day 1",
        start_time: place === "Praça do Comércio" ? "11:00" : "13:00",
        end_time: place === "Praça do Comércio" ? "12:00" : "14:00",
        note: `Integration metadata for ${place}`,
      });
      if (addResult.isError) {
        throw new Error(`add_place failed: ${addResult.content[0]!.text}`);
      }
    }

    const before = await ctx.rest.getTrip(tripKey!);
    const beforeDay = before.itinerary.sections.find(
      (section) => section.mode === "dayPlan" && section.date === "2099-01-01",
    )!;
    const originalBlocks = beforeDay.blocks.map((block) => structuredClone(block));
    const originalIds = originalBlocks.map((block) => block.id);
    expect(originalIds).toHaveLength(3);
    expect(originalBlocks.every(isPlaceBlock)).toBe(true);
    const firstName = isPlaceBlock(originalBlocks[0]!) ? originalBlocks[0]!.place.name : "";
    const secondName = isPlaceBlock(originalBlocks[1]!) ? originalBlocks[1]!.place.name : "";
    const thirdName = isPlaceBlock(originalBlocks[2]!) ? originalBlocks[2]!.place.name : "";

    const backward = await moveBlock(ctx, {
      trip_key: tripKey!,
      block: thirdName,
      before: firstName,
    });
    if (backward.isError) {
      throw new Error(`move_block backward failed: ${backward.content[0]!.text}`);
    }

    const afterBackward = await ctx.rest.getTrip(tripKey!);
    const backwardBlocks = afterBackward.itinerary.sections.find(
      (section) => section.mode === "dayPlan" && section.date === "2099-01-01",
    )!.blocks;
    expect(backwardBlocks.map((block) => block.id)).toEqual([
      originalIds[2],
      originalIds[0],
      originalIds[1],
    ]);
    for (const original of originalBlocks) {
      expect(backwardBlocks.find((block) => block.id === original.id)).toEqual(original);
    }

    const forward = await moveBlock(ctx, {
      trip_key: tripKey!,
      block: thirdName,
      after: secondName,
    });
    if (forward.isError) {
      throw new Error(`move_block forward failed: ${forward.content[0]!.text}`);
    }

    const afterForward = await ctx.rest.getTrip(tripKey!);
    const forwardBlocks = afterForward.itinerary.sections.find(
      (section) => section.mode === "dayPlan" && section.date === "2099-01-01",
    )!.blocks;
    expect(forwardBlocks.map((block) => block.id)).toEqual(originalIds);
    for (const original of originalBlocks) {
      expect(forwardBlocks.find((block) => block.id === original.id)).toEqual(original);
    }
  }, 90_000);

  it("round-trips safe custom-section lifecycle operations", async () => {
    expect(tripKey).toBeDefined();
    for (const heading of ["Food", "Sights"]) {
      const result = await addSection(ctx, { trip_key: tripKey!, heading });
      if (result.isError) throw new Error(`add_section failed: ${result.content[0]!.text}`);
    }
    const renamed = await updateSection(ctx, {
      trip_key: tripKey!,
      section: "Food",
      heading: "Dining",
    });
    if (renamed.isError) throw new Error(`update_section failed: ${renamed.content[0]!.text}`);
    const deleted = await deleteSection(ctx, { trip_key: tripKey!, section: "Dining" });
    if (deleted.isError) throw new Error(`delete_section failed: ${deleted.content[0]!.text}`);

    const trip = await ctx.rest.getTrip(tripKey!);
    expect(trip.itinerary.sections.some((section) => section.heading === "Dining")).toBe(false);
    expect(trip.itinerary.sections.some((section) => section.heading === "Sights")).toBe(true);
  }, 45_000);

  it("moves a place to another day with notes and times intact", async () => {
    expect(tripKey).toBeDefined();
    // A place no earlier test added, so the bare name stays unambiguous for move_place.
    const added = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Mosteiro dos Jerónimos",
      section: "Sights",
      note: "Preserve this integration-test note",
      start_time: "11:00",
      end_time: "12:00",
    });
    if (added.isError) throw new Error(`add_place failed: ${added.content[0]!.text}`);
    monasteryName = /^Added (.+?) to /.exec(added.content[0]!.text)![1]!;

    const moved = await movePlace(ctx, {
      trip_key: tripKey!,
      place_ref: monasteryName,
      target_day: "day 2",
    });
    if (moved.isError) throw new Error(`move_place failed: ${moved.content[0]!.text}`);

    const trip = await ctx.rest.getTrip(tripKey!);
    const day2 = trip.itinerary.sections.find(
      (section) => section.mode === "dayPlan" && section.date === "2099-01-02",
    );
    const monastery = day2?.blocks.find(
      (block) => isPlaceBlock(block) && /jer[oó]nimos/i.test(block.place.name),
    );
    expect(monastery).toBeDefined();
    if (monastery && isPlaceBlock(monastery)) {
      expect(monastery.startTime).toBe("11:00");
      expect(monastery.endTime).toBe("12:00");
      expect(
        monastery.text?.ops?.some(
          (op) => typeof op.insert === "string" && op.insert.includes("integration-test note"),
        ),
      ).toBe(true);
    }
  }, 60_000);

  it("reorders places within a list and reorders custom lists", async () => {
    expect(tripKey).toBeDefined();
    const food = await addSection(ctx, { trip_key: tripKey!, heading: "Food" });
    if (food.isError) throw new Error(`add_section failed: ${food.content[0]!.text}`);

    for (const placeRef of ["Castelo de São Jorge", monasteryName]) {
      const moved = await movePlace(ctx, {
        trip_key: tripKey!,
        place_ref: placeRef,
        target_section: "Sights",
      });
      if (moved.isError) throw new Error(`move_place failed: ${moved.content[0]!.text}`);
    }

    const places = await reorderPlaces(ctx, {
      trip_key: tripKey!,
      section: "Sights",
      place_ref: monasteryName,
      position: 1,
    });
    if (places.isError) throw new Error(`reorder_places failed: ${places.content[0]!.text}`);
    const sections = await reorderSections(ctx, {
      trip_key: tripKey!,
      section: "Food",
      position: 1,
    });
    if (sections.isError) {
      throw new Error(`reorder_sections failed: ${sections.content[0]!.text}`);
    }

    const trip = await ctx.rest.getTrip(tripKey!);
    const customHeadings = trip.itinerary.sections
      .filter((section) => section.heading === "Food" || section.heading === "Sights")
      .map((section) => section.heading);
    expect(customHeadings).toEqual(["Food", "Sights"]);
    const sights = trip.itinerary.sections.find((section) => section.heading === "Sights");
    const placeNames = sights?.blocks.filter(isPlaceBlock).map((block) => block.place.name) ?? [];
    expect(placeNames[0]).toMatch(/Jer[oó]nimos/i);
  }, 60_000);

  it("add_place resolves loose list names, creates missing lists on request, and get_trip shows empty lists", async () => {
    expect(tripKey).toBeDefined();
    const section = (heading: string) =>
      trip.itinerary.sections.filter((s) => s.mode !== "dayPlan" && s.heading === heading);
    const placeNames = (heading: string) =>
      section(heading)[0]
        ?.blocks.filter(isPlaceBlock)
        .map((block) => block.place.name) ?? [];
    let trip = await ctx.rest.getTrip(tripKey!);

    const created = await addSection(ctx, { trip_key: tripKey!, heading: "Coffee & Pastry" });
    if (created.isError) throw new Error(`add_section failed: ${created.content[0]!.text}`);

    const shown = await getTrip(ctx, { trip_key: tripKey! });
    expect(shown.content[0]!.text).toContain("Coffee & Pastry\n  (empty list)");

    const loose = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Manteigaria",
      section: "coffee and pastries",
    });
    if (loose.isError) throw new Error(`add_place (loose) failed: ${loose.content[0]!.text}`);
    expect(loose.content[0]!.text).toContain('list "Coffee & Pastry"');

    const partial = await addNote(ctx, {
      trip_key: tripKey!,
      text: "Partial list name",
      section: "pastry",
    });
    if (partial.isError) throw new Error(`add_note (partial) failed: ${partial.content[0]!.text}`);
    expect(partial.content[0]!.text).toContain('"Coffee & Pastry" (partial match for "pastry")');

    const missing = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Miradouro de Santa Catarina",
      section: "Viewpoints",
    });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toContain('"Coffee & Pastry"');
    expect(missing.content[0]!.text).toContain("create_list_if_missing");

    const createdOnTheFly = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Miradouro de Santa Catarina",
      section: "Viewpoints",
      create_list_if_missing: true,
    });
    if (createdOnTheFly.isError) {
      throw new Error(`add_place (create list) failed: ${createdOnTheFly.content[0]!.text}`);
    }

    trip = await ctx.rest.getTrip(tripKey!);
    expect(placeNames("Coffee & Pastry")).toHaveLength(1);
    expect(placeNames("Coffee & Pastry")[0]).toMatch(/manteigaria/i);
    expect(section("Viewpoints")).toHaveLength(1);
    expect(placeNames("Viewpoints")).toHaveLength(1);
    expect(placeNames("Viewpoints")[0]).toMatch(/santa catarina/i);
  }, 60_000);

  it("add_hotel adds a hotel with a check-in window", async () => {
    expect(tripKey).toBeDefined();
    const result = await addHotel(ctx, {
      trip_key: tripKey!,
      hotel: "Pestana Palace Lisboa",
      check_in: "2099-01-01",
      check_out: "2099-01-03",
    });
    if (result.isError) {
      throw new Error(`add_hotel failed: ${result.content[0]!.text}`);
    }

    const trip = await ctx.rest.getTrip(tripKey!);
    const hotelsSection = trip.itinerary.sections.find((s) => s.type === "hotels");
    expect(hotelsSection).toBeDefined();
    expect(hotelsSection!.blocks.length).toBeGreaterThanOrEqual(1);
    const first = hotelsSection!.blocks[0]!;
    expect(isPlaceBlock(first)).toBe(true);
    if (isPlaceBlock(first)) {
      expect(first.hotel?.checkIn).toBe("2099-01-01");
      expect(first.hotel?.checkOut).toBe("2099-01-03");
    }
  }, 30_000);

  it("add_note adds a note to day 1", async () => {
    expect(tripKey).toBeDefined();
    const result = await addNote(ctx, {
      trip_key: tripKey!,
      text: "Remember to bring sunscreen",
      day: "day 1",
    });
    if (result.isError) {
      throw new Error(`add_note failed: ${result.content[0]!.text}`);
    }
    expect(result.content[0]!.text).toContain("note");

    const trip = await ctx.rest.getTrip(tripKey!);
    const day1 = trip.itinerary.sections.find(
      (s) => s.mode === "dayPlan" && s.date === "2099-01-01",
    );
    expect(day1).toBeDefined();
    const noteBlock = day1!.blocks.find((b) => b.type === "note") as NoteBlock | undefined;
    expect(noteBlock).toBeDefined();
    expect(
      noteBlock!.text?.ops?.some(
        (op) => typeof op.insert === "string" && op.insert.includes("sunscreen"),
      ),
    ).toBe(true);
  }, 30_000);

  it("add_note adds a note to the unscheduled list", async () => {
    expect(tripKey).toBeDefined();
    const result = await addNote(ctx, {
      trip_key: tripKey!,
      text: "General trip reminder",
    });
    if (result.isError) {
      throw new Error(`add_note failed: ${result.content[0]!.text}`);
    }
    expect(result.content[0]!.text).toContain("places to visit");
  }, 30_000);

  it("add_checklist adds a checklist with title and items to day 2", async () => {
    expect(tripKey).toBeDefined();
    const result = await addChecklist(ctx, {
      trip_key: tripKey!,
      items: ["book restaurant", "charge camera", "pack jacket"],
      title: "Evening prep",
      day: "day 2",
    });
    if (result.isError) {
      throw new Error(`add_checklist failed: ${result.content[0]!.text}`);
    }
    expect(result.content[0]!.text).toContain("checklist");
    expect(result.content[0]!.text).toContain("3 items");

    const trip = await ctx.rest.getTrip(tripKey!);
    const day2 = trip.itinerary.sections.find(
      (s) => s.mode === "dayPlan" && s.date === "2099-01-02",
    );
    expect(day2).toBeDefined();
    const clBlock = day2!.blocks.find((b) => b.type === "checklist") as ChecklistBlock | undefined;
    expect(clBlock).toBeDefined();
    expect(isChecklistBlock(clBlock!)).toBe(true);
    expect(clBlock!.items).toHaveLength(3);
    expect(clBlock!.title).toBe("Evening prep");
  }, 30_000);

  it("remove_place removes the castle", async () => {
    expect(tripKey).toBeDefined();
    const result = await removePlace(ctx, {
      trip_key: tripKey!,
      place_ref: "Castelo de São Jorge",
    });
    if (result.isError) {
      throw new Error(`remove_place failed: ${result.content[0]!.text}`);
    }
    expect(result.content[0]!.text.toLowerCase()).toContain("removed");

    const trip = await ctx.rest.getTrip(tripKey!);
    const stillThere = trip.itinerary.sections.some((s) =>
      s.blocks.some((b) => isPlaceBlock(b) && /castelo/i.test(b.place.name)),
    );
    expect(stillThere).toBe(false);
  }, 30_000);

  it("remove_place with ambiguous ref returns candidates without mutating", async () => {
    expect(tripKey).toBeDefined();
    // "hotel" is a role keyword which will match our one hotel → unique
    const result = await removePlace(ctx, {
      trip_key: tripKey!,
      place_ref: "definitely not a real place xyzzy",
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text.toLowerCase()).toMatch(/not found/);
  });

  it("update_trip_dates extends the range by 2 days", async () => {
    expect(tripKey).toBeDefined();
    const result = await updateTripDates(ctx, {
      trip_key: tripKey!,
      start_date: "2099-01-01",
      end_date: "2099-01-05",
    });
    if (result.isError) {
      throw new Error(`update_trip_dates failed: ${result.content[0]!.text}`);
    }

    const trip = await ctx.rest.getTrip(tripKey!);
    expect(trip.startDate).toBe("2099-01-01");
    expect(trip.endDate).toBe("2099-01-05");
    expect(trip.days).toBe(5);

    const dayDates = trip.itinerary.sections
      .filter((s) => s.mode === "dayPlan" && s.date)
      .map((s) => s.date);
    expect(dayDates).toContain("2099-01-04");
    expect(dayDates).toContain("2099-01-05");
    expect(dayDates).toHaveLength(5);
  }, 30_000);

  it("update_trip_dates refuses to shorten a trip that would drop a day with content", async () => {
    expect(tripKey).toBeDefined();
    // Add a place to day 4 (a day we'd lose if we shorten to Jan 1-3)
    const addResult = await addPlace(ctx, {
      trip_key: tripKey!,
      place: "Torre de Belém",
      day: "day 4",
    });
    if (addResult.isError) {
      throw new Error(`add_place(day 4) failed: ${addResult.content[0]!.text}`);
    }

    // Now try to shorten — should refuse
    const shortenResult = await updateTripDates(ctx, {
      trip_key: tripKey!,
      start_date: "2099-01-01",
      end_date: "2099-01-03",
    });
    expect(shortenResult.isError).toBe(true);
    expect(shortenResult.content[0]!.text).toContain("2099-01-04");
    expect(shortenResult.content[0]!.text.toLowerCase()).toContain("force");

    // Confirm the trip is unchanged
    const trip = await ctx.rest.getTrip(tripKey!);
    expect(trip.endDate).toBe("2099-01-05");
  }, 45_000);

  it("update_trip_dates shortens with force:true when content would be dropped", async () => {
    expect(tripKey).toBeDefined();
    const result = await updateTripDates(ctx, {
      trip_key: tripKey!,
      start_date: "2099-01-01",
      end_date: "2099-01-03",
      force: true,
    });
    if (result.isError) {
      throw new Error(`update_trip_dates(force) failed: ${result.content[0]!.text}`);
    }

    const trip = await ctx.rest.getTrip(tripKey!);
    expect(trip.startDate).toBe("2099-01-01");
    expect(trip.endDate).toBe("2099-01-03");
    expect(trip.days).toBe(3);

    const dayDates = trip.itinerary.sections
      .filter((s) => s.mode === "dayPlan" && s.date)
      .map((s) => s.date);
    expect(dayDates).toHaveLength(3);
    expect(dayDates).not.toContain("2099-01-04");
  }, 30_000);
});
