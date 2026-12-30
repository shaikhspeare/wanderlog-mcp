import { WanderlogError } from "../errors.js";

/**
 * Police, ambulance and fire numbers from the UK government's travel advice
 * (https://www.gov.uk/foreign-travel-advice, Open Government Licence v3.0).
 * It covers some 225 countries and territories in one format, with a review
 * date on each page. The text is passed on word for word: a number that was
 * picked out or filled in wrongly could cost someone the call that matters.
 */
export type EmergencyInfo = {
  lines: string[];
  url: string;
  reviewed: string;
  /** Set when the text is kept here instead of fetched: the day it was read. */
  read?: string;
};

/** Where Wanderlog's name for a country and the end of its GOV.UK address differ. */
const SLUGS: Record<string, string> = {
  bahamas: "the-bahamas",
  bonaire: "bonaire-sint-eustatius-saba",
  "brunei-darussalam": "brunei",
  "cabo-verde": "cape-verde",
  "cook-islands": "cook-islands-tokelau-and-niue",
  "czech-republic": "czechia",
  "eswatini-swaziland": "eswatini",
  "east-timor": "timor-leste",
  gambia: "the-gambia",
  "ivory-coast": "cote-d-ivoire",
  macau: "macao",
  "myanmar-burma": "myanmar",
  nauru: "naoero",
  niue: "cook-islands-tokelau-and-niue",
  "palestinian-territories": "palestine",
  "pitcairn-islands": "pitcairn-island",
  "republic-of-kiribati": "kiribati",
  "republic-of-north-macedonia": "north-macedonia",
  "reunion-island": "reunion",
  "st-barthelemy": "st-martin-and-st-barthelemy",
  "st-martin": "st-martin-and-st-barthelemy",
  tokelau: "cook-islands-tokelau-and-niue",
  "turks-and-caicos": "turks-and-caicos-islands",
  turkiye: "turkey",
  "united-states": "usa",
};

const UNITED_KINGDOM: EmergencyInfo = {
  lines: ["Telephone: 999 or 112"],
  url: "https://www.gov.uk/guidance/999-and-112-the-uks-national-emergency-numbers",
  reviewed: "2025-04-01",
  read: "2026-12-30",
};

export function countrySlug(country: string): string {
  const slug = country
    .normalize("NFKD")
    .replace(/[\u0300-\u036f.]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .replace(/^saint-/, "st-");
  return SLUGS[slug] ?? slug;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(\w+);/g, (entity, name: string) => ENTITIES[name] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
}

/** Every line under the "Emergency services" heading, up to the next heading of the same level. */
function readEmergencySection(html: string): string[] {
  const heading = /<h([23])[^>]*>\s*Emergency services/i.exec(html);
  if (!heading) return [];
  const rest = html.slice(heading.index + heading[0].length);
  const next = rest.search(new RegExp(`<h[2-${heading[1]}][\\s>]`));
  const [, ...lines] = (next < 0 ? rest : rest.slice(0, next))
    .split(/<\/(?:p|li|h\d)>|<br\s*\/?>/i)
    .map(plainText);
  return lines.filter((line) => line.length > 0);
}

/** Null when GOV.UK has no page for the country, or its page gives no emergency numbers. */
export async function getEmergencyInfo(country: string): Promise<EmergencyInfo | null> {
  const slug = countrySlug(country);
  if (slug === "united-kingdom") return UNITED_KINGDOM;

  let response: Response;
  try {
    response = await fetch(`https://www.gov.uk/api/content/foreign-travel-advice/${slug}`, {
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw unavailable(`Could not reach www.gov.uk: ${(err as Error).message}`);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw unavailable(`www.gov.uk answered ${response.status}`);

  const { details } = (await response.json()) as {
    details?: { reviewed_at?: string; parts?: Array<{ slug?: string; body?: string }> };
  };
  const help = details?.parts?.find((part) => part.slug === "getting-help");
  const lines = readEmergencySection(help?.body ?? "");
  if (lines.length === 0) return null;
  return {
    lines,
    url: `https://www.gov.uk/foreign-travel-advice/${slug}/getting-help`,
    reviewed: details?.reviewed_at?.slice(0, 10) ?? "date unknown",
  };
}

function unavailable(message: string): WanderlogError {
  return new WanderlogError(message, "source_unavailable");
}
