import { describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { buildTripUrl, getTripUrl, pickKey } from "../../src/tools/get-trip-url.ts";
import { queenstownTrip } from "../fixtures/queenstown-trip.ts";
import type { TripPlan } from "../../src/types.ts";

describe("pickKey", () => {
  it("edit mode returns editKey", () => {
    expect(pickKey(queenstownTrip, "edit")).toBe("vzyrsyhgxvonvxcz");
  });

  it("view mode returns viewKey", () => {
    expect(pickKey(queenstownTrip, "view")).toBe("qsqxrlrzov");
  });

  it("suggest mode returns suggestKey", () => {
    expect(pickKey(queenstownTrip, "suggest")).toBe("zztknrxgjxrv");
  });

  it("view and suggest modes never fall back to a link with more access", () => {
    const trip: TripPlan = { ...queenstownTrip, viewKey: undefined, suggestKey: undefined };
    expect(() => pickKey(trip, "view")).toThrow("no view link");
    expect(() => pickKey(trip, "suggest")).toThrow("no suggest link");
  });

  it("edit mode falls back to trip.key when editKey is missing", () => {
    const trip: TripPlan = { ...queenstownTrip, editKey: undefined };
    expect(pickKey(trip, "edit")).toBe("vzyrsyhgxvonvxcz");
  });
});

describe("getTripUrl", () => {
  const ask = (trip: TripPlan, mode: "edit" | "view" | "suggest") =>
    getTripUrl(
      {
        config: { baseUrl: "https://wanderlog.com" },
        tripCache: { get: async () => trip },
      } as unknown as AppContext,
      { trip_key: trip.key, mode },
    );

  it.each(["view", "suggest"] as const)(
    "refuses instead of labelling an edit link as a %s link, every time it is asked",
    async (mode) => {
      const trip: TripPlan = { ...queenstownTrip, viewKey: undefined, suggestKey: undefined };
      const replies = [await ask(trip, mode), await ask(trip, mode), await ask(trip, mode)];
      expect(replies[0]!.isError).toBe(true);
      expect(replies[0]!.content[0]!.text).not.toContain(trip.editKey);
      for (const reply of replies) expect(reply).toEqual(replies[0]);
    },
  );

  it("offers the read-only link when only the suggest link is missing", async () => {
    const reply = await ask({ ...queenstownTrip, suggestKey: undefined }, "suggest");
    expect(reply.isError).toBe(true);
    expect(reply.content[0]!.text).toContain('use mode "view"');
    const without = await ask({ ...queenstownTrip, viewKey: undefined }, "view");
    expect(without.content[0]!.text).not.toContain('use mode "view"');
  });

  it("labels a real view link as read-only", async () => {
    const result = await ask(queenstownTrip, "view");
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toBe(
      "https://wanderlog.com/plan/qsqxrlrzov\n(Read-only link — safe to share.)",
    );
  });
});

describe("buildTripUrl", () => {
  it("builds an edit URL with the default base", () => {
    expect(buildTripUrl(queenstownTrip, "edit")).toBe(
      "https://wanderlog.com/plan/vzyrsyhgxvonvxcz",
    );
  });

  it("builds a view URL", () => {
    expect(buildTripUrl(queenstownTrip, "view")).toBe("https://wanderlog.com/plan/qsqxrlrzov");
  });

  it("builds a suggest URL", () => {
    expect(buildTripUrl(queenstownTrip, "suggest")).toBe("https://wanderlog.com/plan/zztknrxgjxrv");
  });

  it("honors a custom base URL", () => {
    expect(buildTripUrl(queenstownTrip, "edit", "https://staging.wanderlog.com")).toBe(
      "https://staging.wanderlog.com/plan/vzyrsyhgxvonvxcz",
    );
  });
});
