import { WanderlogError } from "../errors.js";
import type { Contributor, TripPlan } from "../types.js";

export function tripMembers(trip: TripPlan): Contributor[] {
  const seen = new Map<number, Contributor>();
  for (const person of [...(trip.contributors ?? []), ...(trip.editors ?? [])]) {
    if (person && typeof person.id === "number" && !seen.has(person.id))
      seen.set(person.id, person);
  }
  return [...seen.values()];
}

export function memberLabel(person: Contributor): string {
  return person.name && person.name !== person.username
    ? `${person.name} (@${person.username})`
    : `@${person.username}`;
}

function fold(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/^@/, "").trim().toLowerCase();
}

/**
 * Resolve a person by display name or username among the trip's members.
 * "me"/"you"/"myself" resolve to the signed-in user.
 */
export function resolveMember(
  trip: TripPlan,
  ref: string,
  selfId: number | undefined,
): Contributor {
  const members = tripMembers(trip);
  const wanted = fold(ref);
  if (["me", "myself", "i", "you", "toi"].includes(wanted) && selfId != null) {
    const self = members.find((m) => m.id === selfId);
    if (self) return self;
  }
  const exact = members.filter((m) => fold(m.username) === wanted || fold(m.name ?? "") === wanted);
  const matches =
    exact.length > 0
      ? exact
      : members.filter(
          (m) => fold(m.username).includes(wanted) || fold(m.name ?? "").includes(wanted),
        );
  if (matches.length === 1) return matches[0]!;
  const roster = members.map(memberLabel).join(", ") || "(none)";
  if (matches.length === 0) {
    throw new WanderlogError(
      `No collaborator matching "${ref}" on "${trip.title}". Members: ${roster}.`,
      "member_not_found",
      "Only registered Wanderlog users who joined the trip can be named here. Use wanderlog_list_collaborators to see them.",
    );
  }
  throw new WanderlogError(
    `"${ref}" matches several collaborators: ${matches.map(memberLabel).join(", ")}. Use the @username.`,
    "member_ambiguous",
  );
}

export type BudgetUser = { type: "registered"; id: number };

/**
 * Resolve split-with names to budget users. "everyone"/"all" means every trip member.
 * Wanderlog only splits between registered members of the trip.
 */
export function resolveSplitWith(
  trip: TripPlan,
  refs: string[],
  selfId: number | undefined,
): Contributor[] {
  if (refs.some((r) => ["everyone", "all", "tat ca", "tất cả"].includes(r.trim().toLowerCase()))) {
    return tripMembers(trip);
  }
  const people = new Map<number, Contributor>();
  for (const ref of refs) {
    const person = resolveMember(trip, ref, selfId);
    people.set(person.id, person);
  }
  return [...people.values()];
}

export function budgetUser(person: Contributor): BudgetUser {
  return { type: "registered", id: person.id };
}

export function memberNameById(trip: TripPlan, id: number | undefined): string {
  if (id == null) return "unknown";
  const person = tripMembers(trip).find((m) => m.id === id);
  return person ? memberLabel(person) : "a former member";
}
