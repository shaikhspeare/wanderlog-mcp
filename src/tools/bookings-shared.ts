import { WanderlogValidationError } from "../errors.js";
import type { Json0Op } from "../ot/apply.js";
import type { QuillDelta } from "../types.js";
import { buildNoteDelta, buildNoteReplaceDelta } from "./shared.js";

export type Path = Array<string | number>;

/** od+oi when the key exists, oi alone when it does not. */
export function setField(path: Path, oldValue: unknown, newValue: unknown): Json0Op {
  return oldValue === undefined
    ? { p: path, oi: newValue }
    : { p: path, od: oldValue, oi: newValue };
}

/**
 * Ops that set each defined key of `patch` on `parent`. A missing parent is
 * inserted whole, since json0 cannot set a key under an absent object.
 */
export function patchObject(
  base: Path,
  parentKey: string,
  parent: Record<string, unknown> | undefined,
  patch: Record<string, unknown>,
): Json0Op[] {
  const entries = Object.entries(patch).filter(
    ([key, value]) => value !== undefined && (!parent || parent[key] !== value),
  );
  if (entries.length === 0) return [];
  if (!parent) return [{ p: [...base, parentKey], oi: Object.fromEntries(entries) }];
  return entries.map(([key, value]) => setField([...base, parentKey, key], parent[key], value));
}

export function sameList(a: unknown, b: string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
}

export function notesOp(base: Path, existing: QuillDelta | undefined, notes: string): Json0Op {
  if (!existing?.ops?.length) return setField([...base, "text"], existing, buildNoteDelta(notes));
  return { p: [...base, "text"], t: "rich-text", o: buildNoteReplaceDelta(existing, notes) };
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const DAY_MS = 86_400_000;

/**
 * Flight times are local to each airport, so an arrival can read earlier than
 * its departure (Tokyo 17:00 → Los Angeles 10:00 the same day). Only reject an
 * arrival date more than a day before the departure date.
 */
export function validateFlightDates(departDate: string, arriveDate: string): void {
  if (Date.parse(arriveDate) < Date.parse(departDate) - DAY_MS) {
    throw new WanderlogValidationError(
      `Arrival date ${arriveDate} is before departure date ${departDate}.`,
    );
  }
}
