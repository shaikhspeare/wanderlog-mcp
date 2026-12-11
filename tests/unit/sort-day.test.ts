import { describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { computeMoveOps, computeSortedOrder, sortDay } from "../../src/tools/sort-day.ts";
import type { Block, TripPlan } from "../../src/types.ts";

function place(id: number, startTime?: string, endTime?: string): Block {
  const block: Record<string, unknown> = {
    id,
    type: "place",
    place: { name: `Place ${id}`, place_id: `p${id}` },
    text: { ops: [{ insert: `note for ${id}\n` }] },
  };
  if (startTime) block.startTime = startTime;
  if (endTime) block.endTime = endTime;
  return block as unknown as Block;
}

function note(id: number): Block {
  return { id, type: "note", text: { ops: [{ insert: `note ${id}\n` }] } } as unknown as Block;
}

function tripWithDay(blocks: Block[]): TripPlan {
  return {
    id: 1,
    key: "k",
    title: "Test Trip",
    userId: 1,
    privacy: "private",
    startDate: "2026-06-01",
    endDate: "2026-06-02",
    days: 2,
    placeCount: 0,
    schemaVersion: 2,
    createdAt: "",
    updatedAt: "",
    itinerary: {
      sections: [
        {
          id: 10,
          type: "normal",
          mode: "placeList",
          heading: "Places to visit",
          date: null,
          blocks: [],
        },
        { id: 11, type: "normal", mode: "dayPlan", heading: "", date: "2026-06-01", blocks },
        { id: 12, type: "normal", mode: "dayPlan", heading: "", date: "2026-06-02", blocks: [] },
      ],
    },
  } as unknown as TripPlan;
}

function makeFakeContext(trip: TripPlan): {
  ctx: AppContext;
  snapshot: () => TripPlan;
  submittedOps: Json0Op[][];
} {
  const submittedOps: Json0Op[][] = [];
  const entry = { snapshot: structuredClone(trip), version: 1, geos: [] };
  const client = {
    isSubscribed: true,
    version: 1,
    async submit(ops: Json0Op[]) {
      submittedOps.push(ops);
      this.version += 1;
    },
  };
  const ctx = {
    pool: { get: () => client },
    tripCache: {
      getEntry: async () => entry,
      applyLocalOp: (_key: string, ops: Json0Op[], version: number) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
        entry.version = version;
      },
      invalidate: () => {},
    },
  } as unknown as AppContext;
  return { ctx, snapshot: () => entry.snapshot, submittedOps };
}

function dayIds(trip: TripPlan): number[] {
  return trip.itinerary.sections[1]!.blocks.map((block) => block.id);
}

describe("computeSortedOrder", () => {
  it("sorts timed blocks chronologically", () => {
    expect(computeSortedOrder([place(3, "13:00"), place(1, "08:00"), place(2, "10:30")])).toEqual([
      1, 2, 3,
    ]);
  });

  it("leaves notes and untimed places in their positions", () => {
    const blocks = [note(90), place(2, "19:00"), place(80), place(1, "08:00"), note(91)];
    expect(computeSortedOrder(blocks)).toEqual([90, 1, 80, 2, 91]);
  });

  it("keeps the current order for equal start times", () => {
    expect(computeSortedOrder([place(5, "09:00"), place(6, "09:00"), place(4, "08:00")])).toEqual([
      4, 5, 6,
    ]);
  });

  it("treats malformed start times as untimed", () => {
    const blocks = [place(1, "25:00"), place(3, "12:00"), place(2, "09:00")];
    expect(computeSortedOrder(blocks)).toEqual([1, 2, 3]);
  });
});

describe("computeMoveOps", () => {
  const path = ["itinerary", "sections", 1, "blocks"];

  it("returns no ops when the order is already right", () => {
    expect(computeMoveOps(path, [1, 2, 3], [1, 2, 3])).toEqual([]);
  });

  it("produces sequential lm ops that reach the desired order", () => {
    const current = [5, 4, 3, 2, 1];
    const desired = [1, 2, 3, 4, 5];
    const ops = computeMoveOps(path, current, desired);
    const trip = tripWithDay(current.map((id) => place(id)));
    expect(dayIds(applyOp(trip, ops))).toEqual(desired);
    for (const op of ops) {
      expect(op.p.slice(0, 4)).toEqual(path);
      expect(typeof op.lm).toBe("number");
    }
  });
});

describe("sortDay", () => {
  it("says the day is already in order and submits nothing", async () => {
    const { ctx, submittedOps } = makeFakeContext(
      tripWithDay([note(9), place(1, "08:00"), place(2, "12:00")]),
    );
    const result = await sortDay(ctx, { trip_key: "k", day: "day 1" });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("already in chronological order");
    expect(submittedOps).toHaveLength(0);
  });

  it("sorts timed stops, keeps the top note in place and moves blocks intact", async () => {
    const breakfast = place(5, "07:30", "08:15");
    const trip = tripWithDay([
      note(9),
      place(1, "09:00", "11:00"),
      place(4, "19:00"),
      note(3),
      breakfast,
    ]);
    const { ctx, snapshot, submittedOps } = makeFakeContext(trip);

    const result = await sortDay(ctx, { trip_key: "k", day: "2026-06-01" });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain("Sorted day 2026-06-01");
    expect(submittedOps).toHaveLength(1);
    expect(dayIds(snapshot())).toEqual([9, 5, 1, 3, 4]);
    expect(snapshot().itinerary.sections[1]!.blocks[1]).toEqual(breakfast);
  });

  it("returns an error for a day outside the trip without submitting", async () => {
    const { ctx, submittedOps } = makeFakeContext(tripWithDay([place(1, "08:00")]));
    const result = await sortDay(ctx, { trip_key: "k", day: "2026-06-09" });
    expect(result.isError).toBe(true);
    expect(submittedOps).toHaveLength(0);
  });
});
