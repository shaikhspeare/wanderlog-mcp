import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { WanderlogError } from "../../src/errors.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { addPlace } from "../../src/tools/add-place.ts";
import { isPlaceBlock } from "../../src/types.ts";
import { checklistTrip } from "../fixtures/checklist-trip.ts";

const PLACE_ID = "ChIJcafe";
const request = {
  trip_key: "T",
  place_id: PLACE_ID,
  day: "day 1",
  note: "Order the **custard tart**",
  start_time: "09:00",
  end_time: "10:30",
};

/** A trip whose connection drops after `savesBeforeDrop` successful saves. */
function makeFakeContext(savesBeforeDrop = Number.POSITIVE_INFINITY) {
  const entry = { snapshot: structuredClone(checklistTrip), version: 1, geos: [] };
  const submitted: Json0Op[][] = [];
  const ctx = {
    userId: 3656632,
    rest: {
      getPlaceDetails: async (placeId: string) => ({ name: "Corner Cafe", place_id: placeId }),
      getPlacePhotos: async () => ["photo-1"],
    },
    pool: {
      get: () => ({
        isSubscribed: true,
        version: 1,
        async submit(ops: Json0Op[]) {
          if (submitted.length >= savesBeforeDrop) {
            throw new WanderlogError("WebSocket closed", "ws_closed");
          }
          submitted.push(ops);
        },
      }),
    },
    tripCache: {
      getEntry: async () => entry,
      applyLocalOp: (_key: string, ops: Json0Op[], version: number) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
        entry.version = version;
      },
      invalidate: () => {},
    },
  } as unknown as AppContext;
  const cafes = () =>
    entry.snapshot.itinerary.sections.flatMap((section) =>
      section.blocks
        .filter((block) => isPlaceBlock(block) && block.place.place_id === PLACE_ID)
        .map((block) => ({ section: section.heading || section.date, block })),
    );
  return { ctx, submitted, cafes };
}

describe("addPlace saves everything at once", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves the place with its photos, note and times in one submit", async () => {
    const { ctx, submitted, cafes } = makeFakeContext();

    const result = await addPlace(ctx, request);

    expect(result.isError).toBeUndefined();
    expect(submitted).toHaveLength(1);
    expect(cafes()).toHaveLength(1);
    expect(cafes()[0]!.block).toMatchObject({
      startTime: "09:00",
      endTime: "10:30",
      imageKeys: ["photo-1"],
      text: {
        ops: [
          { insert: "Order the " },
          { insert: "custard tart", attributes: { bold: true } },
          { insert: "\n" },
        ],
      },
    });
  });

  it("cannot leave half a place when the connection drops after the first save", async () => {
    const { ctx, cafes } = makeFakeContext(1);

    const result = await addPlace(ctx, request);

    expect(result.isError).toBeUndefined();
    expect(cafes()).toHaveLength(1);
    expect(cafes()[0]!.block).toMatchObject({ startTime: "09:00", endTime: "10:30" });
  });

  it("adds to a day and a list together, or to neither", async () => {
    const both = { ...request, section: "Places to visit" };

    const dropped = makeFakeContext(0);
    expect((await addPlace(dropped.ctx, both)).isError).toBe(true);
    expect(dropped.cafes()).toHaveLength(0);

    const { ctx, submitted, cafes } = makeFakeContext(1);
    expect((await addPlace(ctx, both)).isError).toBeUndefined();
    expect(submitted).toHaveLength(1);
    expect(cafes().map(({ section }) => section)).toEqual(["Places to visit", "Arrival day"]);
    const [first, second] = cafes().map(({ block }) => block);
    expect(first).toMatchObject({ startTime: "09:00", imageKeys: ["photo-1"] });
    expect(second).toMatchObject({ startTime: "09:00", imageKeys: ["photo-1"] });
    expect(first!.id).not.toBe(second!.id);
  });

  it("gives the day and the list a copy each, so that editing one leaves the other alone", async () => {
    const { ctx, cafes } = makeFakeContext();
    await addPlace(ctx, { ...request, section: "Places to visit" });
    const [first, second] = cafes().map(({ block }) => block as Record<string, unknown>);
    expect(second).toMatchObject({ imageKeys: ["photo-1"], place: { place_id: PLACE_ID } });
    expect(second!.place).not.toBe(first!.place);
    expect(second!.imageKeys).not.toBe(first!.imageKeys);
  });

  it("leaves the note and times off when they aren't given", async () => {
    const { ctx, cafes } = makeFakeContext();

    await addPlace(ctx, { trip_key: "T", place_id: PLACE_ID, day: "day 1" });

    const block = cafes()[0]!.block;
    expect(block.text).toEqual({ ops: [{ insert: "\n" }] });
    expect(block).not.toHaveProperty("startTime");
    expect(block).not.toHaveProperty("endTime");
  });

  it("sends the same edit every time for the same request", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.123456789);

    const runs = [];
    for (let run = 0; run < 5; run++) {
      const { ctx, submitted } = makeFakeContext();
      const result = await addPlace(ctx, { ...request, section: "Places to visit" });
      runs.push({ submitted, reply: result.content[0]!.text });
    }

    for (const run of runs) expect(run).toEqual(runs[0]);
  });
});
