import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AppContext } from "../context.js";
import type { TripPlan } from "../types.js";

export function backupDirectory(ctx: AppContext): string {
  const root = ctx.config.backupDir ?? join(homedir(), ".wanderlog-mcp", "backups");
  // HTTP mode serves several accounts from one process; keep their backups apart.
  return ctx.userId != null ? join(root, String(ctx.userId)) : root;
}

function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 40);
  return slug || "trip";
}

function timestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
}

export type TripBackup = { path: string; trip: TripPlan; bytes: number };

/** Fetch the trip fresh over REST (not the cache) and write it to a JSON file. */
export async function writeTripBackup(
  ctx: AppContext,
  tripKey: string,
  now = new Date(),
): Promise<TripBackup> {
  const trip = await ctx.rest.getTrip(tripKey);
  const dir = backupDirectory(ctx);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${slugify(trip.title)}-${tripKey}-${timestamp(now)}.json`);
  const body = JSON.stringify(
    {
      format: "wanderlog-mcp-backup",
      version: 1,
      exportedAt: now.toISOString(),
      tripKey,
      tripPlan: trip,
    },
    null,
    2,
  );
  await writeFile(path, body, { encoding: "utf8", mode: 0o600 });
  return { path, trip, bytes: Buffer.byteLength(body) };
}

export function describeTripContents(trip: TripPlan): string {
  const sections = trip.itinerary?.sections ?? [];
  const blocks = sections.reduce((n, s) => n + (s.blocks?.length ?? 0), 0);
  const expenses = trip.itinerary?.budget?.expenses?.length ?? 0;
  const days = sections.filter((s) => s.mode === "dayPlan").length;
  return `${days} days, ${blocks} items, ${expenses} expenses`;
}
