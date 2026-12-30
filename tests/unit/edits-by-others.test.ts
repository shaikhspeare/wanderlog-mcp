import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ws from "ws";
import { TripCache } from "../../src/cache/trip-cache.ts";
import type { AppContext } from "../../src/context.ts";
import { addNote } from "../../src/tools/add-note.ts";
import { removeNote } from "../../src/tools/remove-note.ts";
import { ShareDBPool } from "../../src/transport/sharedb.ts";
import type { TripPlan } from "../../src/types.ts";

vi.mock("ws", async () => {
  const { EventEmitter } = await import("node:events");
  class FakeWebSocket extends EventEmitter {
    static readonly OPEN = 1;
    static instances: FakeWebSocket[] = [];
    readyState = FakeWebSocket.OPEN;
    readonly sent: unknown[] = [];
    constructor() {
      super();
      FakeWebSocket.instances.push(this);
    }
    send(data: string): void {
      this.sent.push(JSON.parse(data));
    }
    close(): void {}
    terminate(): void {}
  }
  return { default: FakeWebSocket };
});

type Frame = { a: string; v?: number; seq?: number; op?: any[] };
type FakeSocket = { sent: Frame[]; emit(event: string, data: unknown): boolean };
const sockets = (ws as unknown as { instances: FakeSocket[] }).instances;

const note = (text: string) => ({
  id: parseInt(text, 36),
  type: "note",
  text: { ops: [{ insert: text }] },
});
const trip = (notes: string[]) =>
  ({
    title: "Lisbon",
    itinerary: {
      sections: [
        { id: 1, mode: "dayPlan", type: "normal", date: "2099-01-01", blocks: notes.map(note) },
      ],
    },
  }) as unknown as TripPlan;
const at = (index: number) => ["itinerary", "sections", 0, "blocks", index];

const flush = () => vi.advanceTimersByTimeAsync(0);
let trips = 0;

/** A trip that is open here and in someone else's browser, with Wanderlog's side played by hand. */
async function open(...notes: string[]) {
  const key = `trip${++trips}`;
  const config = { wsBaseUrl: "wss://test", baseUrl: "https://test" } as any;
  const pool = new ShareDBPool(config);
  let isLost = false;
  const rest = {
    getTripWithResources: async () => {
      if (isLost) throw new Error("no connection");
      return { geos: [] };
    },
  } as any;
  const tripCache = new TripCache(rest, pool);
  const ctx = { userId: 1, rest, pool, tripCache } as unknown as AppContext;

  let real = { v: 7, notes };
  let answered = 0;
  const receive = (frame: object) =>
    sockets.at(-1)!.emit("message", Buffer.from(JSON.stringify(frame)));
  const sent = (a: string) => sockets.flatMap((s) => s.sent).filter((frame) => frame.a === a);

  const wanderlog = {
    /** What the trip looks like now, for whoever asks from here on. */
    has: (v: number, ...now: string[]) => (real = { v, notes: now }),
    timesAsked: () => sent("s").length,
    edits: () => sent("op"),
    /** Lets everything run, and answers when the trip is asked for. */
    settle: async () => {
      for (await flush(); sent("s").length > answered; await flush()) {
        answered++;
        receive({ a: "s", data: { v: real.v, data: trip(real.notes) } });
      }
    },
    connect: async () => {
      receive({ a: "init", id: "us" });
      receive({ a: "hs", id: "us" });
      await wanderlog.settle();
    },
    drop: () => sockets.at(-1)!.emit("close", 1006),
    theyAdd: (v: number, text: string) =>
      receive({ a: "op", v, src: "them", seq: 1, op: [{ p: at(0), li: note(text) }] }),
    accept: async (v: number) => {
      receive({ a: "op", v, src: "us", seq: sent("op").at(-1)!.seq });
      await wanderlog.settle();
    },
    refuse: async (message: string) => {
      receive({ a: "op", src: "us", seq: sent("op").at(-1)!.seq, error: { message } });
      await wanderlog.settle();
    },
    tooMany: () => receive({ code: 4001, message: "Too many requests" }),
  };

  const text = (result: { content: Array<{ text: string }> }) => result.content[0]!.text;
  const add = (note: string) =>
    addNote(ctx, { trip_key: key, day: "2099-01-01", text: note }).then(text);
  const remove = (note: string) => removeNote(ctx, { trip_key: key, text: note }).then(text);
  const read = () => tripCache.get(key);

  const opened = read();
  await flush();
  await wanderlog.connect();
  await opened;
  /** From here on the trip cannot be read any more. */
  const losing = () => {
    isLost = true;
    pool.get(key).refresh = async () => Promise.reject(new Error("no connection"));
  };
  return { wanderlog, add, remove, read, losing, readForAgent: () => tripCache.read(key) };
}

describe("a trip that someone else is editing too", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("removes the right note after both saved at the same moment", async () => {
    const { wanderlog, add, remove } = await open("alpha", "bravo", "charlie", "delta");
    const added = add("ours");
    await wanderlog.settle();
    // Theirs was first. Wanderlog sends it, sends it again, and then accepts ours.
    wanderlog.theyAdd(7, "theirs");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(9, "theirs", "alpha", "bravo", "charlie", "delta", "ours");
    await wanderlog.accept(8);
    expect(await added).toContain("Added note");

    const removed = remove("bravo");
    await wanderlog.settle();
    const edit = { v: 9, op: [{ p: at(2), ld: note("bravo") }] };
    expect(wanderlog.edits().at(-1)).toMatchObject(edit);
    wanderlog.has(10, "theirs", "alpha", "charlie", "delta", "ours");
    await wanderlog.accept(9);
    expect(await removed).toContain('Removed note "bravo"');
  });

  it("asks for the trip again once, on the same connection, when it is needed", async () => {
    const { wanderlog, read, readForAgent } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.theyAdd(8, "more");
    wanderlog.has(9, "more", "theirs", "alpha");
    await wanderlog.settle();
    expect(wanderlog.timesAsked()).toBe(1);

    const reads = [read(), readForAgent()];
    await wanderlog.settle();
    for (const now of reads) expect(await now).toEqual(trip(["more", "theirs", "alpha"]));
    await read();
    expect(wanderlog.timesAsked()).toBe(2);
    expect(sockets).toHaveLength(1);
  });

  it("asks once more when the trip was edited while it was on its way", async () => {
    const { wanderlog, read } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(8, "theirs", "alpha");
    const first = read();
    await flush();
    wanderlog.theyAdd(8, "more");
    await wanderlog.settle();
    await first;

    wanderlog.has(9, "more", "theirs", "alpha");
    const second = read();
    await wanderlog.settle();
    expect(await second).toEqual(trip(["more", "theirs", "alpha"]));
  });

  it("starts from scratch when the connection drops while the trip is on its way", async () => {
    const { wanderlog, read } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    const now = read();
    await flush();
    wanderlog.drop();
    wanderlog.has(8, "theirs", "alpha");
    await flush();
    await wanderlog.connect();
    expect(await now).toEqual(trip(["theirs", "alpha"]));
    expect(sockets).toHaveLength(2);
  });

  it("ignores an edit that the trip already contains", async () => {
    const { wanderlog, read, remove } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(9, "more", "theirs", "alpha");
    const now = read();
    await wanderlog.settle();
    await now;
    wanderlog.theyAdd(7, "theirs");

    void remove("alpha");
    await wanderlog.settle();
    expect(wanderlog.timesAsked()).toBe(2);
    expect(wanderlog.edits().at(-1)).toMatchObject({ v: 9, op: [{ p: at(2) }] });
  });

  it("asks again after an edit of ours too, as Wanderlog may have kept theirs instead", async () => {
    const { wanderlog, add, remove } = await open("alpha", "bravo");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(8, "theirs", "alpha", "bravo");
    const added = add("ours");
    await wanderlog.settle();
    wanderlog.has(9, "more", "theirs", "alpha", "bravo");
    await wanderlog.accept(8);
    await added;

    void remove("alpha");
    await wanderlog.settle();
    expect(wanderlog.edits().at(-1)).toMatchObject({ op: [{ p: at(2), ld: note("alpha") }] });
  });

  it("reports an accepted edit as saved even when the trip cannot be read again", async () => {
    const { wanderlog, add, losing } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(8, "theirs", "alpha");
    const added = add("ours");
    await wanderlog.settle();
    losing();
    await wanderlog.accept(8);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await added).toContain("Added note");
  });

  it("does not ask again when nobody else has edited the trip lately", async () => {
    const { wanderlog, read, add } = await open("alpha");
    wanderlog.theyAdd(7, "theirs");
    wanderlog.has(8, "theirs", "alpha");
    const now = read();
    await wanderlog.settle();
    await now;
    await vi.advanceTimersByTimeAsync(6 * 60_000);

    for (const v of [8, 9]) {
      const added = add(`ours${v}`);
      await wanderlog.settle();
      await wanderlog.accept(v);
      expect(await added).toContain("Added note");
    }
    expect(wanderlog.timesAsked()).toBe(2);
    expect(wanderlog.edits().at(-1)).toMatchObject({ v: 9, op: [{ p: at(3) }] });
  });

  it("says that a refused edit may have been saved, and starts from scratch", async () => {
    // Wanderlog refuses one of two simultaneous edits, but not always the one it leaves out.
    const { wanderlog, add, read } = await open("alpha");
    const added = add("ours");
    await wanderlog.settle();
    await wanderlog.refuse("Conflict from simultaneous commit");
    expect(await added).toMatch(/may have been saved/);

    wanderlog.has(8, "alpha", "ours");
    const now = read();
    await flush();
    await wanderlog.connect();
    expect(await now).toEqual(trip(["alpha", "ours"]));
  });

  it("does not repeat an edit after a wait when the trip has changed meanwhile", async () => {
    const { wanderlog, remove } = await open("alpha", "bravo");
    const removed = remove("bravo");
    await wanderlog.settle();
    wanderlog.tooMany();
    await flush();
    wanderlog.theyAdd(7, "theirs");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(wanderlog.edits()).toHaveLength(1);
    expect(await removed).toContain("Too many requests");
  });
});
