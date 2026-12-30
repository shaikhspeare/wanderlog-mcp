import { applyOp, type Json0Op } from "../ot/apply.js";
import { WanderlogError } from "../errors.js";
import type { RestClient } from "../transport/rest.js";
import type { ShareDBClient, ShareDBPool } from "../transport/sharedb.js";
import type { Geo, TripPlan } from "../types.js";

const COLD_READ_TIMEOUT_MS = 5_000;
const EDITING_TOGETHER_MS = 5 * 60_000;
const TIMED_OUT = Symbol("timed out");

export type CacheEntry = {
  snapshot: TripPlan;
  version: number;
  geos: Geo[];
  client: ShareDBClient;
  /** The latest version of the trip that we did not make alone. */
  newerVersion?: number;
  remoteOpListener: (ops: Json0Op[], version: number) => void;
  closedListener: (code: number) => void;
};

/** Someone else has edited the trip since we read it, so our copy may not match it. */
export function isOutdated(entry: CacheEntry): boolean {
  return (entry.newerVersion ?? 0) > entry.version;
}

/**
 * Live trip cache. On first access, validates the trip exists via REST
 * (fast 404 path for bad keys), then subscribes via ShareDBPool for live
 * updates.
 *
 * An edit by someone else only makes the entry outdated, and the next use asks
 * for the trip again on the open connection. We cannot work out the new trip
 * ourselves: when two people save at the same moment, Wanderlog sends the other
 * edit twice, may move ours, and may even keep only one of the two after saying
 * yes to both. One item too many in our copy, and the next edit hits another
 * item than the one it named.
 *
 * Callers can read `entry.snapshot` and `entry.version` to prepare submit
 * ops with the correct version vector.
 */
export class TripCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly subscribing = new Map<string, Promise<CacheEntry>>();
  private readonly othersEditedAt = new Map<string, number>();

  constructor(
    private readonly rest: RestClient,
    private readonly pool: ShareDBPool,
  ) {}

  async get(tripKey: string): Promise<TripPlan> {
    const entry = await this.ensureEntry(tripKey);
    return entry.snapshot;
  }

  /**
   * Read-only access that cannot hang on a slow cold subscribe. A warm entry is
   * served from the cache, which `submitOp` keeps current, so reads see our own
   * writes. A cold trip waits up to `timeoutMs` for the subscribe, then falls
   * back to a REST read while the subscribe keeps running to warm the cache.
   */
  async read(tripKey: string, timeoutMs = COLD_READ_TIMEOUT_MS): Promise<TripPlan> {
    const warm = this.entries.get(tripKey);
    if (warm?.client.isSubscribed && !isOutdated(warm)) return warm.snapshot;

    const subscribe = this.ensureEntry(tripKey);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    });
    try {
      const winner = await Promise.race([subscribe, timedOut]);
      if (winner !== TIMED_OUT) return winner.snapshot;
    } finally {
      clearTimeout(timer);
    }

    // Auth and not-found errors would have rejected `subscribe` before the
    // timeout, so a late rejection here is a transport problem worth a log line.
    subscribe.catch((err: Error) => {
      console.error(`[wanderdog] background subscribe for a trip failed: ${err.message}`);
    });
    return this.rest.getTrip(tripKey);
  }

  async getEntry(tripKey: string): Promise<CacheEntry> {
    return this.ensureEntry(tripKey);
  }

  private async ensureEntry(tripKey: string): Promise<CacheEntry> {
    const pending = this.subscribing.get(tripKey);
    if (pending) return pending;

    const existing = this.entries.get(tripKey);
    if (existing?.client.isSubscribed && !isOutdated(existing)) return existing;

    const promise = existing?.client.isSubscribed
      ? this.refresh(tripKey, existing)
      : this.subscribeAndCache(tripKey);
    this.subscribing.set(tripKey, promise);
    try {
      return await promise;
    } finally {
      this.subscribing.delete(tripKey);
    }
  }

  /** Reads the trip again on the open connection, ten times faster than from scratch. */
  private async refresh(tripKey: string, entry: CacheEntry): Promise<CacheEntry> {
    try {
      entry.snapshot = await entry.client.refresh();
      entry.version = entry.client.version;
      return entry;
    } catch {
      return this.subscribeAndCache(tripKey);
    }
  }

  private async subscribeAndCache(tripKey: string): Promise<CacheEntry> {
    this.deleteEntry(tripKey);

    // REST pre-check: fails fast with 404 → WanderlogNotFoundError.
    // Without this, a bogus trip key hangs on the WS subscribe timeout.
    // The response also gives us the trip's associated geos, which the
    // WebSocket snapshot doesn't include — we store them for search biasing.
    const { geos } = await this.rest.getTripWithResources(tripKey);

    const client = this.pool.get(tripKey);
    try {
      const snapshot = await client.subscribe();

      const remoteOpListener = (_ops: Json0Op[], version: number) => {
        this.othersEditedAt.set(tripKey, Date.now());
        const current = this.entries.get(tripKey);
        if (current?.client === client) current.newerVersion = version;
      };
      const closedListener = () => {
        if (this.entries.get(tripKey)?.client === client) {
          // Retiring the client suppresses background resubscription, which
          // could otherwise refresh the client without refreshing this cache.
          this.deleteEntry(tripKey);
        }
      };

      client.on("remoteOp", remoteOpListener);
      client.on("closed", closedListener);

      if (!client.isSubscribed) {
        client.off("remoteOp", remoteOpListener);
        client.off("closed", closedListener);
        throw new WanderlogError(
          `Trip ${tripKey} subscription closed before it could be cached`,
          "ws_closed",
        );
      }

      const entry: CacheEntry = {
        snapshot,
        version: client.version,
        geos,
        client,
        remoteOpListener,
        closedListener,
      };
      this.entries.set(tripKey, entry);
      return entry;
    } catch (err) {
      this.pool.evict(tripKey, client);
      throw err;
    }
  }

  /**
   * Called after submitting an op ourselves. Applies the op locally and
   * bumps the version so the cache matches what the server just accepted.
   * While someone else is editing too, the entry becomes outdated instead.
   */
  applyLocalOp(tripKey: string, ops: Json0Op[], newVersion: number): void {
    const entry = this.entries.get(tripKey);
    if (!entry) return;
    if (Date.now() - (this.othersEditedAt.get(tripKey) ?? 0) < EDITING_TOGETHER_MS) {
      entry.newerVersion = newVersion;
      return;
    }
    entry.snapshot = applyOp(entry.snapshot, ops);
    entry.version = newVersion;
  }

  private deleteEntry(tripKey: string): void {
    const entry = this.entries.get(tripKey);
    if (!entry) return;
    entry.client.off("remoteOp", entry.remoteOpListener);
    entry.client.off("closed", entry.closedListener);
    this.entries.delete(tripKey);
    this.pool.evict(tripKey, entry.client);
  }

  invalidate(tripKey: string): void {
    this.deleteEntry(tripKey);
  }

  clear(): void {
    for (const tripKey of this.entries.keys()) {
      this.deleteEntry(tripKey);
    }
  }
}
