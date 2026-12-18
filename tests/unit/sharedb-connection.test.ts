import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ws from "ws";
import { ShareDBClient } from "../../src/transport/sharedb.ts";

vi.mock("ws", async () => {
  const { EventEmitter } = await import("node:events");

  class FakeWebSocket extends EventEmitter {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    static instances: FakeWebSocket[] = [];

    readyState = FakeWebSocket.CONNECTING;
    readonly sent: Array<Record<string, unknown>> = [];

    constructor() {
      super();
      FakeWebSocket.instances.push(this);
    }

    send(data: string): void {
      if (this.readyState !== FakeWebSocket.OPEN) throw new Error("WebSocket is not open");
      this.sent.push(JSON.parse(data));
    }

    close(): void {
      this.terminate();
    }

    terminate(): void {
      if (this.readyState === FakeWebSocket.CLOSED) return;
      this.readyState = FakeWebSocket.CLOSED;
      this.emit("close", 1006);
    }

    open(): void {
      this.readyState = FakeWebSocket.OPEN;
      this.emit("open");
    }

    receive(frame: unknown): void {
      this.emit("message", Buffer.from(JSON.stringify(frame)));
    }

    sentActions(): unknown[] {
      return this.sent.map((f) => f.a);
    }
  }

  return { default: FakeWebSocket };
});

type FakeSocket = {
  readyState: number;
  sent: Array<Record<string, unknown>>;
  emit(event: string, ...args: unknown[]): boolean;
  open(): void;
  receive(frame: unknown): void;
  terminate(): void;
  sentActions(): unknown[];
};
const FakeWebSocket = ws as unknown as { instances: FakeSocket[] };

const config = { wsBaseUrl: "wss://test", baseUrl: "https://test", userAgent: "test" } as any;
const INIT = { a: "init", id: "sess", protocol: 1, protocolMinor: 2, type: "json0" };
const HS = { a: "hs", id: "sess", protocol: 1, protocolMinor: 2, type: "json0" };
const SUBSCRIBE_ACK = { a: "s", c: "TripPlans", d: "tripA", data: { v: 7, data: { title: "t" } } };

const flush = () => vi.advanceTimersByTimeAsync(0);
const latestSocket = () => FakeWebSocket.instances.at(-1)!;

function completeHandshake(socket: FakeSocket): void {
  socket.open();
  socket.receive(INIT);
  socket.receive(HS);
}

async function subscribedClient() {
  const client = new ShareDBClient(config, "tripA");
  const subscribed = client.subscribe();
  completeHandshake(latestSocket());
  await flush();
  latestSocket().receive(SUBSCRIBE_ACK);
  await subscribed;
  return client;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ShareDBClient connection lifecycle", () => {
  it("sends the handshake only after the server's init frame", async () => {
    const client = new ShareDBClient(config, "tripA");
    const connected = client.connect();
    const socket = latestSocket();

    socket.open();
    expect(socket.sent).toEqual([]);

    socket.receive(INIT);
    expect(socket.sentActions()).toEqual(["hs"]);

    socket.receive(HS);
    await expect(connected).resolves.toBeUndefined();
    client.close();
  });

  it("ignores late events from a socket that has been replaced", async () => {
    const client = new ShareDBClient(config, "tripA");
    const first = client.connect();
    const staleSocket = latestSocket();
    const firstFailed = expect(first).rejects.toMatchObject({ code: "ws_timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await firstFailed;

    const subscribed = client.subscribe();
    const current = latestSocket();
    expect(current).not.toBe(staleSocket);
    completeHandshake(current);
    await flush();
    current.receive(SUBSCRIBE_ACK);
    await subscribed;

    const timerBefore = (client as any).reconnectTimer;
    expect(() => {
      staleSocket.emit("open");
      staleSocket.emit("message", Buffer.from(JSON.stringify(INIT)));
      staleSocket.emit("close", 1006);
    }).not.toThrow();
    expect(client.isSubscribed).toBe(true);
    expect((client as any).reconnectTimer).toBe(timerBefore);

    // The reconnect scheduled by the timed-out attempt finds the live socket.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(client.isSubscribed).toBe(true);
    client.close();
  });

  it("shares one socket between the reconnect timer and an in-flight connect()", async () => {
    const client = await subscribedClient();
    latestSocket().terminate();
    expect((client as any).reconnectTimer).toBeDefined();

    const toolConnect = client.connect();
    expect(FakeWebSocket.instances).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);

    completeHandshake(latestSocket());
    await toolConnect;
    await flush();
    latestSocket().receive(SUBSCRIBE_ACK);
    await flush();
    expect(client.isSubscribed).toBe(true);
    client.close();
  });

  it("does not leak a rejection when resubscribing after a reconnect fails", async () => {
    const client = await subscribedClient();
    latestSocket().terminate();

    await vi.advanceTimersByTimeAsync(1_000);
    const reconnected = latestSocket();
    completeHandshake(reconnected);
    await flush();
    expect(reconnected.sentActions()).toEqual(["hs", "s"]);

    reconnected.receive({ error: { message: "boom" } });
    await flush();

    expect(client.isSubscribed).toBe(false);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect((client as any).reconnectTimer).toBeUndefined();
    client.close();
  });

  it("deduplicates concurrent subscribe() calls into one request", async () => {
    const client = new ShareDBClient(config, "tripA");
    const a = client.subscribe();
    const b = client.subscribe();
    const socket = latestSocket();
    completeHandshake(socket);
    await flush();

    expect(socket.sentActions().filter((x) => x === "s")).toHaveLength(1);
    socket.receive(SUBSCRIBE_ACK);
    await expect(Promise.all([a, b])).resolves.toEqual([{ title: "t" }, { title: "t" }]);
    client.close();
  });
});

describe("ShareDBClient connect failures", () => {
  it.each([
    [401, { code: "auth_expired" }],
    [403, { code: "auth_expired" }],
    [502, { code: "ws_upgrade_failed", message: "WebSocket upgrade failed: 502" }],
  ])("maps a %i upgrade response", async (statusCode, expected) => {
    const connected = new ShareDBClient(config, "tripA").connect();
    latestSocket().emit("unexpected-response", {}, { statusCode });
    await expect(connected).rejects.toMatchObject(expected);
  });

  it("rejects with the socket's own error", async () => {
    const connected = new ShareDBClient(config, "tripA").connect();
    latestSocket().emit("error", new Error("ECONNREFUSED"));
    await expect(connected).rejects.toThrow("ECONNREFUSED");
  });

  it("rejects when the handshake cannot be sent", async () => {
    const connected = new ShareDBClient(config, "tripA").connect();
    latestSocket().receive(INIT); // still CONNECTING, so send() throws
    await expect(connected).rejects.toThrow("WebSocket is not open");
  });

  it.each([
    ["a bare rejection without a message", { code: 4002 }, "(4002): unknown", "ws_rejected"],
    ["a string error frame", { error: "no such trip" }, "no such trip", "ws_error"],
  ])("rejects on %s", async (_case, frame, message, code) => {
    const connected = new ShareDBClient(config, "tripA").connect();
    const socket = latestSocket();
    socket.open();
    socket.receive(INIT);
    socket.receive(frame);
    await expect(connected).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it("ignores frames that aren't JSON objects", async () => {
    const client = new ShareDBClient(config, "tripA");
    const connected = client.connect();
    const socket = latestSocket();
    socket.open();
    socket.emit("message", Buffer.from("not json"));
    socket.receive(null);
    socket.receive(42);
    socket.receive(INIT);
    socket.receive(HS);
    await expect(connected).resolves.toBeUndefined();
    client.close();
  });
});

describe("ShareDBClient subscribe", () => {
  it("returns the cached snapshot without asking again", async () => {
    const client = await subscribedClient();
    await expect(client.subscribe()).resolves.toEqual({ title: "t" });
    expect(latestSocket().sentActions()).toEqual(["hs", "s"]);
    expect(client.version).toBe(7);
    client.close();
  });

  it("fails when the subscribe ack has no snapshot", async () => {
    const client = new ShareDBClient(config, "tripA");
    const subscribed = client.subscribe();
    completeHandshake(latestSocket());
    await flush();
    latestSocket().receive({ a: "s", c: "TripPlans", d: "tripA" });
    await expect(subscribed).rejects.toMatchObject({ code: "subscribe_failed" });
    expect(client.isSubscribed).toBe(false);
    client.close();
  });

  it("times out when the server never acks the subscribe", async () => {
    const client = new ShareDBClient(config, "tripA");
    const subscribed = client.subscribe();
    const failed = expect(subscribed).rejects.toMatchObject({ code: "subscribe_timeout" });
    completeHandshake(latestSocket());
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    client.close();
  });

  it("ignores an unsolicited subscribe ack and unknown frame types", async () => {
    const client = await subscribedClient();
    latestSocket().receive({ ...SUBSCRIBE_ACK, data: { v: 99, data: { title: "other" } } });
    latestSocket().receive({ a: "p", c: "TripPlans", d: "tripA" });
    await expect(client.subscribe()).resolves.toEqual({ title: "t" });
    expect(client.version).toBe(7);
    client.close();
  });
});

describe("ShareDBClient remote ops", () => {
  const remoteOp = [{ p: ["title"], od: "t", oi: "Renamed in the browser" }];

  it("emits another client's op and adopts the server's version", async () => {
    const client = await subscribedClient();
    const listener = vi.fn();
    client.on("remoteOp", listener);

    latestSocket().receive({
      a: "op",
      c: "TripPlans",
      d: "tripA",
      v: 12,
      src: "browser",
      seq: 3,
      op: remoteOp,
    });

    expect(listener).toHaveBeenCalledWith(remoteOp, 13);
    expect(client.version).toBe(13);
    client.close();
  });

  it("ignores an op frame that carries no operations", async () => {
    const client = await subscribedClient();
    const listener = vi.fn();
    client.on("remoteOp", listener);

    latestSocket().receive({ a: "op", c: "TripPlans", d: "tripA", v: 7, src: "browser", op: [] });

    expect(listener).not.toHaveBeenCalled();
    expect(client.version).toBe(7);
    client.close();
  });
});

describe("ShareDBClient submit", () => {
  const op = [{ p: ["title"], od: "t", oi: "New title" }];
  const ack = (seq: number, { v = 7, src = "sess" } = {}) => ({
    a: "op",
    c: "TripPlans",
    d: "tripA",
    v,
    seq,
    src,
  });

  it("refuses to submit before subscribing", async () => {
    await expect(new ShareDBClient(config, "tripA").submit(op)).rejects.toMatchObject({
      code: "not_subscribed",
    });
  });

  it("refuses an empty op", async () => {
    const client = await subscribedClient();
    await expect(client.submit([])).rejects.toMatchObject({ code: "empty_op" });
    client.close();
  });

  it("sends the op at the current version and adopts the version it was applied at", async () => {
    const client = await subscribedClient();
    const submitted = client.submit(op);

    expect(latestSocket().sent.at(-1)).toEqual({
      a: "op",
      c: "TripPlans",
      d: "tripA",
      v: 7,
      seq: 1,
      x: {},
      op,
    });
    // The server transformed our op past two concurrent ones before applying it
    latestSocket().receive(ack(1, { v: 9 }));
    await expect(submitted).resolves.toBeUndefined();
    expect(client.version).toBe(10);
    client.close();
  });

  it("takes the session id from the handshake when the server sent no init", async () => {
    const client = new ShareDBClient(config, "tripA");
    const subscribed = client.subscribe();
    const socket = latestSocket();
    socket.open();
    socket.receive({ ...HS, id: "hs-session" });
    await flush();
    socket.receive(SUBSCRIBE_ACK);
    await subscribed;

    const submitted = client.submit(op);
    socket.receive(ack(1, { src: "hs-session" }));
    await expect(submitted).resolves.toBeUndefined();
    client.close();
  });

  it("does not mistake another session's op with the same seq for our ack", async () => {
    const client = await subscribedClient();
    const remote = vi.fn();
    client.on("remoteOp", remote);
    const submitted = client.submit(op);
    let settled = false;
    submitted.then(
      () => (settled = true),
      () => (settled = true),
    );

    latestSocket().receive({ ...ack(1, { v: 9, src: "browser" }), op });
    await flush();
    expect(settled).toBe(false);
    expect(remote).toHaveBeenCalledWith(op, 10);

    latestSocket().receive(ack(1, { v: 12 }));
    await expect(submitted).resolves.toBeUndefined();
    expect(client.version).toBe(13);
    client.close();
  });

  it("fails only the op an error frame names by seq", async () => {
    const client = await subscribedClient();
    const first = client.submit(op);
    const second = client.submit(op);
    const timers = vi.getTimerCount();

    latestSocket().receive({ error: { message: "Op rejected" }, seq: 1 });
    await expect(first).rejects.toMatchObject({ code: "ws_op_rejected", message: "Op rejected" });
    expect(vi.getTimerCount()).toBe(timers - 1);

    latestSocket().receive(ack(2));
    await expect(second).resolves.toBeUndefined();
    client.close();
  });

  it.each([
    ["an error frame without a seq", { error: { message: "boom" } }, "ws_error", "boom"],
    [
      "an error frame with an unknown seq",
      { error: { message: "boom" }, seq: 99 },
      "ws_error",
      "boom",
    ],
    ["an error frame without a message", { error: {} }, "ws_error", "unknown"],
    [
      "a rate-limit rejection",
      { code: 4001, message: "Too many requests" },
      "rate_limited",
      "Wanderlog rejected the request (4001): Too many requests",
    ],
  ])("fails every pending op on %s", async (_case, frame, code, message) => {
    const client = await subscribedClient();
    const results = Promise.allSettled([client.submit(op), client.submit(op)]);

    latestSocket().receive(frame);

    for (const result of await results) {
      expect(result).toMatchObject({ status: "rejected", reason: { code, message } });
    }
    client.close();
  });

  it("times out when the server never acks", async () => {
    const client = await subscribedClient();
    const failed = expect(client.submit(op)).rejects.toMatchObject({ code: "submit_timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    client.close();
  });

  it("fails at once when the socket is no longer open", async () => {
    const client = await subscribedClient();
    latestSocket().readyState = 3;
    await expect(client.submit(op)).rejects.toMatchObject({ code: "ws_not_open" });
    client.close();
  });

  it("fails pending ops when the client is closed", async () => {
    const client = await subscribedClient();
    const submitted = client.submit(op);
    client.close();
    await expect(submitted).rejects.toMatchObject({ code: "ws_closed", message: "Client closed" });
  });
});

describe("ShareDBClient after close()", () => {
  it("never opens another socket, even if a reconnect was in flight", async () => {
    const client = await subscribedClient();
    latestSocket().terminate();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);

    client.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});
