import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { errorResult, textResult, type ToolResult } from "./result.js";
import { backupDirectory } from "./trip-backup-shared.js";

const PREVIEW_LINES = 40;

export const exportExpensesCsvInputSchema = {
  trip_key: z.string().min(1).describe("The trip whose expenses to export."),
  save_to_file: z
    .boolean()
    .default(true)
    .describe("Also save the CSV next to the trip backups and return its path. Default true."),
};

export const exportExpensesCsvDescription = `
Exports a trip's expenses as CSV, using Wanderlog's own export (ID, Date, Expense, Amount,
Currency, Category, Paid by). Returns the CSV text (first ${PREVIEW_LINES} rows) and, by default,
the path of a saved .csv file with every row.
`.trim();

export async function exportExpensesCsv(
  ctx: AppContext,
  args: { trip_key: string; save_to_file?: boolean },
): Promise<ToolResult> {
  try {
    const trip = await ctx.tripCache.get(args.trip_key);
    const csv = await ctx.rest.getExpensesCsv(args.trip_key);
    const rows = csv.split(/\r?\n/).filter((line) => line.length > 0);
    const count = Math.max(0, rows.length - 1);
    const lines = [`Expenses of "${trip.title}": ${count} row(s).`];
    if (args.save_to_file ?? true) {
      const dir = backupDirectory(ctx);
      await mkdir(dir, { recursive: true });
      const path = join(
        dir,
        `${args.trip_key}-expenses-${new Date().toISOString().slice(0, 10)}.csv`,
      );
      await writeFile(path, csv, { encoding: "utf8", mode: 0o600 });
      lines.push(`Saved to ${path}.`);
    }
    const preview = rows.slice(0, PREVIEW_LINES + 1).join("\n");
    lines.push("", preview);
    if (rows.length > PREVIEW_LINES + 1)
      lines.push(`… (${rows.length - PREVIEW_LINES - 1} more rows in the file)`);
    return textResult(lines.join("\n"));
  } catch (err) {
    return errorResult(err);
  }
}
