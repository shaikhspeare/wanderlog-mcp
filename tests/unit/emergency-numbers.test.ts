import { afterEach, describe, expect, it, vi } from "vitest";
import { countrySlug, getEmergencyInfo } from "../../src/transport/emergency-numbers.ts";
import { govUkPage } from "../fixtures/gov-uk-pages.ts";

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown = {}) =>
  vi.fn(
    async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }),
  );

describe("countrySlug", () => {
  it.each([
    ["South Korea", "south-korea"],
    ["United States", "usa"],
    ["Turkiye", "turkey"],
    ["Türkiye", "turkey"],
    ["Czech Republic", "czechia"],
    ["Ivory Coast", "cote-d-ivoire"],
    ["Côte d'Ivoire", "cote-d-ivoire"],
    ["Bosnia & Herzegovina", "bosnia-and-herzegovina"],
    ["Eswatini (Swaziland)", "eswatini"],
    ["The Bahamas", "the-bahamas"],
    ["Bahamas", "the-bahamas"],
    ["Greenland", "greenland"],
    ["Macau", "macao"],
    ["Nauru", "naoero"],
    ["Saint Lucia", "st-lucia"],
    ["St. Vincent and the Grenadines", "st-vincent-and-the-grenadines"],
    ["Turks and Caicos", "turks-and-caicos-islands"],
  ])("finds the page for %s", (name, slug) => {
    expect(countrySlug(name)).toBe(slug);
  });
});

describe("getEmergencyInfo", () => {
  it.each([
    ["South Korea", ["Ambulance: 119", "Fire: 119", "Police: 112"]],
    ["United Arab Emirates", ["Ambulance: 998", "Fire: 997", "Police: 999"]],
    ["Austria", ["Ambulance or rescue: 144", "Fire: 122", "Police: 133"]],
    ["South Sudan", ["There are no central emergency numbers in South Sudan."]],
    [
      "Madagascar",
      [
        "Ambulance or police emergency",
        "Telephone: 17",
        "Mobile: 117",
        "To contact the police station directly, call 19, or 119 from a mobile phone.",
        "Fire",
        "Telephone: 18",
        "Mobile: 118",
      ],
    ],
  ])("quotes the official page for %s word for word", async (country, lines) => {
    vi.stubGlobal("fetch", answer(200, govUkPage(country)));
    expect((await getEmergencyInfo(country))!.lines).toEqual(lines);
  });

  it("gives the source and the date it was reviewed", async () => {
    vi.stubGlobal("fetch", answer(200, govUkPage("South Korea")));
    expect(await getEmergencyInfo("South Korea")).toMatchObject({
      url: "https://www.gov.uk/foreign-travel-advice/south-korea/getting-help",
      reviewed: "2026-12-09",
    });
  });

  it("asks only for the country page and sends no login", async () => {
    const fetchMock = answer(200, govUkPage("South Korea"));
    vi.stubGlobal("fetch", fetchMock);
    await getEmergencyInfo("South Korea");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://www.gov.uk/api/content/foreign-travel-advice/south-korea");
    expect(init?.headers).toBeUndefined();
  });

  it("knows the UK, which its own travel advice leaves out", async () => {
    const fetchMock = answer(500);
    vi.stubGlobal("fetch", fetchMock);
    expect((await getEmergencyInfo("United Kingdom"))!.lines).toEqual(["Telephone: 999 or 112"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("finds nothing for a country with no page, or a page with no numbers", async () => {
    vi.stubGlobal("fetch", answer(404));
    expect(await getEmergencyInfo("Atlantis")).toBeNull();
    vi.stubGlobal("fetch", answer(200, govUkPage("North Korea")));
    expect(await getEmergencyInfo("North Korea")).toBeNull();
  });

  it("fails loudly instead of finding nothing when the site cannot be reached", async () => {
    vi.stubGlobal("fetch", answer(503));
    await expect(getEmergencyInfo("Japan")).rejects.toThrow("www.gov.uk answered 503");
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("fetch failed")));
    await expect(getEmergencyInfo("Japan")).rejects.toThrow("Could not reach www.gov.uk");
  });
});
