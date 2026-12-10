import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WanderlogError } from "../../src/errors.ts";
import { RestClient, retryDelayMs } from "../../src/transport/rest.ts";

function client() {
  return new RestClient({
    cookieHeader: "connect.sid=test",
    baseUrl: "https://wanderlog.test",
    wsBaseUrl: "wss://wanderlog.test",
    userAgent: "wanderdog-test",
  });
}

const ok = () =>
  new Response(JSON.stringify({ success: true, user: { id: 7 } }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
const limited = (retryAfter?: string) =>
  new Response("", { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : {} });

describe("RestClient rate limiting", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it("waits out a 429 and retries", async () => {
    fetchSpy.mockResolvedValueOnce(limited("1")).mockResolvedValueOnce(ok());
    const p = client().getUser();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p).resolves.toMatchObject({ id: 7 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("gives up after three retries with a rate_limited error", async () => {
    fetchSpy.mockImplementation(async () => limited());
    const p = client().getUser();
    const assertion = expect(p).rejects.toSatisfy(
      (e) => e instanceof WanderlogError && e.code === "rate_limited",
    );
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});

describe("retryDelayMs", () => {
  it("reads Retry-After seconds and caps it", () => {
    expect(retryDelayMs("3", 0)).toBe(3_000);
    expect(retryDelayMs("600", 0)).toBe(30_000);
  });

  it("falls back to backoff when the header is missing or junk", () => {
    expect(retryDelayMs(null, 0)).toBe(2_000);
    expect(retryDelayMs("soon", 1)).toBe(4_000);
  });
});
