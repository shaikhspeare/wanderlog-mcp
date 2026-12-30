import { describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { deleteTrip } from "../../src/tools/delete-trip.ts";
import type { TripPlan } from "../../src/types.ts";

type Calls = { deletedKey?: string; invalidatedKey?: string; evictedKey?: string };

function makeFakeContext(
  title: string,
  opts: { deleteThrows?: Error } = {},
): { ctx: AppContext; calls: Calls } {
  const calls: Calls = {};
  const trip = { id: 1, key: "abc", title, itinerary: { sections: [] } } as unknown as TripPlan;
  const ctx = {
    rest: {
      async deleteTrip(tripKey: string) {
        if (opts.deleteThrows) throw opts.deleteThrows;
        calls.deletedKey = tripKey;
      },
    },
    pool: {
      evict: (tripKey: string) => {
        calls.evictedKey = tripKey;
        return true;
      },
    },
    tripCache: {
      get: async () => structuredClone(trip),
      invalidate: (tripKey: string) => {
        calls.invalidatedKey = tripKey;
      },
    },
  } as unknown as AppContext;
  return { ctx, calls };
}

describe("deleteTrip", () => {
  it("refuses to delete when confirm_title doesn't match", async () => {
    const { ctx, calls } = makeFakeContext("Iceland 2027");
    const result = await deleteTrip(ctx, { trip_key: "abc", confirm_title: "Iceland 2026" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("does not match");
    expect(calls).toEqual({});
  });

  it("never gives the title away, so retrying the refusal cannot delete the trip", async () => {
    const { ctx, calls } = makeFakeContext("Iceland 2027");
    const replies = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await deleteTrip(ctx, { trip_key: "abc", confirm_title: "Iceland 2026" });
      expect(result.isError).toBe(true);
      replies.push(result.content[0]!.text);
    }
    expect(replies[0]).not.toContain("Iceland 2027");
    expect(new Set(replies).size).toBe(1);
    expect(calls).toEqual({});
  });

  it.each(["Iceland 2027 ", " Iceland  2027"])(
    "accepts the title %j without its stray spaces, which nobody can see in a refusal",
    async (title) => {
      const { ctx, calls } = makeFakeContext(title);
      const result = await deleteTrip(ctx, { trip_key: "abc", confirm_title: "Iceland 2027" });
      expect(result.isError).toBeUndefined();
      expect(calls.deletedKey).toBe("abc");
    },
  );

  it("deletes the trip, invalidates the cache and evicts the socket", async () => {
    const { ctx, calls } = makeFakeContext("Iceland 2027");
    const result = await deleteTrip(ctx, { trip_key: "abc", confirm_title: "Iceland 2027" });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('Deleted trip "Iceland 2027"');
    expect(calls).toEqual({ deletedKey: "abc", invalidatedKey: "abc", evictedKey: "abc" });
  });

  it("leaves the cache and socket alone when the REST delete fails", async () => {
    const { ctx, calls } = makeFakeContext("Iceland 2027", {
      deleteThrows: new Error("network down"),
    });
    const result = await deleteTrip(ctx, { trip_key: "abc", confirm_title: "Iceland 2027" });
    expect(result.isError).toBe(true);
    expect(calls).toEqual({});
  });
});
