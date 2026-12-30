import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { applyOp, type Json0Op } from "../../src/ot/apply.ts";
import { addSafetyInfo } from "../../src/tools/add-safety-info.ts";
import { createTrip } from "../../src/tools/create-trip.ts";
import type { Block, Geo, PlaceBlock, TripPlan } from "../../src/types.ts";
import { govUkPage } from "../fixtures/gov-uk-pages.ts";
import { queenstownTrip } from "../fixtures/queenstown-trip.ts";

const KOREA: Geo = {
  id: 90,
  name: "Jeju Island",
  countryName: "South Korea",
  latitude: 33.5,
  longitude: 126.5,
};
const AUSTRIA: Geo = {
  id: 91,
  name: "Austria",
  subcategory: "country",
  latitude: 47.6,
  longitude: 14.1,
};

function stay(name: string, country: string): Block {
  return {
    id: 4242,
    type: "place",
    place: {
      name,
      place_id: `ChIJ${name}`,
      address_components: [
        { long_name: country, short_name: "??", types: ["country", "political"] },
      ],
    },
    hotel: { checkIn: "2026-05-03", checkOut: "2026-05-05" },
  } as unknown as PlaceBlock;
}

function makeFakeContext(geos: Geo[], stays: Block[] = []) {
  const trip: TripPlan = structuredClone(queenstownTrip);
  trip.itinerary.sections.push({
    id: 4141,
    type: "hotels",
    mode: "placeList",
    heading: "Hotels and lodging",
    date: null,
    blocks: stays,
  });
  const entry = { snapshot: trip, version: 1, geos };
  const submitted: Json0Op[][] = [];
  const ctx = {
    userId: 1,
    pool: {
      get: () => ({
        isSubscribed: true,
        version: 1,
        submit: async (ops: Json0Op[]) => void submitted.push(ops),
      }),
    },
    tripCache: {
      getEntry: async () => entry,
      applyLocalOp: (_key: string, ops: Json0Op[]) => {
        entry.snapshot = applyOp(entry.snapshot, ops);
      },
      invalidate: () => {},
    },
  } as unknown as AppContext;
  const list = () => entry.snapshot.itinerary.sections.filter((s) => /emergency/i.test(s.heading));
  const run = async () => {
    const result = await addSafetyInfo(ctx, { trip_key: "T" });
    return { ...result, text: result.content[0]!.text };
  };
  return { entry, submitted, list, run };
}

const plain = (block: Block) =>
  (block as { text: { ops: Array<{ insert: string }> } }).text.ops.map((op) => op.insert).join("");

/** Answers from the saved pages; a country in `down` cannot be reached and one without a page is a 404. */
function stubGovUk(...down: string[]) {
  const fetchMock = vi.fn(async (url: string) => {
    const slug = url.split("/").pop()!;
    if (down.includes(slug)) throw new TypeError("fetch failed");
    const known: Record<string, string> = { "south-korea": "South Korea", austria: "Austria" };
    return known[slug]
      ? new Response(JSON.stringify(govUkPage(known[slug])))
      : new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("addSafetyInfo", () => {
  it("adds the official numbers with their source and dates, in one submit", async () => {
    stubGovUk();
    const { run, submitted, list } = makeFakeContext([KOREA]);
    const { isError, text } = await run();
    expect(isError).toBeUndefined();
    expect(submitted).toHaveLength(1);
    expect(list()).toHaveLength(1);
    expect(list()[0]!.blocks.map(plain)).toEqual([
      [
        "Emergency numbers: South Korea",
        "Ambulance: 119",
        "Fire: 119",
        "Police: 112",
        "Source: https://www.gov.uk/foreign-travel-advice/south-korea/getting-help",
        "Page reviewed 2026-12-09, read 2026-12-30.",
        "",
      ].join("\n"),
    ]);
    expect(text).toContain("Police: 112");
  });

  it("covers every country of the trip once, whether it comes from the destination or a stay", async () => {
    stubGovUk();
    const stays = [stay("Hotel Sacher", "Austria"), stay("East house", "South Korea")];
    const { run, list } = makeFakeContext([KOREA], stays);
    await run();
    expect(list()[0]!.blocks.map((b) => plain(b).split("\n")[0])).toEqual([
      "Emergency numbers: South Korea",
      "Emergency numbers: Austria",
    ]);
  });

  // Name, state and country as Wanderlog's destination search gives them.
  it.each([
    ["Hong Kong", null, "China", "hong-kong"],
    ["Macau", "China", "China", "macao"],
    ["Beijing", null, "China", "china"],
    ["Macau", "State of Rio Grande do Norte", "Brazil", "brazil"],
    ["Oranjestad", "Aruba", "Caribbean", "aruba"],
    ["Sint Maarten", null, "Caribbean", "sint-maarten"],
    ["Bonaire", "Caribbean", "Caribbean", "bonaire-sint-eustatius-saba"],
    ["Georgia", null, "United States", "usa"],
  ])("asks for the right page for %s, %s, %s", async (name, stateName, countryName, slug) => {
    const fetchMock = stubGovUk();
    await makeFakeContext([{ ...KOREA, name, stateName, countryName }]).run();
    expect(fetchMock.mock.calls.map(([url]) => url.split("/").pop())).toEqual([slug]);
  });

  it("also covers a country that only has a place to visit", async () => {
    stubGovUk();
    const { run, entry } = makeFakeContext([KOREA]);
    const visit = stay("Vienna Opera", "Austria") as PlaceBlock;
    delete visit.hotel;
    entry.snapshot.itinerary.sections[2]!.blocks.push(visit);
    expect((await run()).text).toContain("Added Austria");
  });

  it("says when the numbers in the list are not those of the page, and leaves them alone", async () => {
    stubGovUk();
    const { run, submitted, list } = makeFakeContext([KOREA]);
    await run();
    const note = list()[0]!.blocks[0] as { text: { ops: Array<{ insert: string }> } };
    for (const op of note.text.ops) op.insert = op.insert.replace("Police: 112", "Police: 911");
    const { text } = await run();
    expect(text).toContain("says something else");
    expect(submitted).toHaveLength(1);
  });

  it("does not claim it read the UK's numbers today", async () => {
    vi.setSystemTime(new Date(2027, 5, 1, 12));
    const { run, list } = makeFakeContext([{ ...KOREA, countryName: "United Kingdom" }]);
    await run();
    expect(plain(list()[0]!.blocks[0]!)).toContain("read 2026-12-30.");
  });

  it("changes nothing when it is called again, and adds only a country that is new", async () => {
    stubGovUk();
    const { run, submitted, entry, list } = makeFakeContext([KOREA]);
    await run();
    const again = await run();
    expect(again.isError).toBeUndefined();
    expect(again.text).toContain("South Korea is already in the list");
    expect(submitted).toHaveLength(1);

    entry.geos.push(AUSTRIA);
    await run();
    expect(submitted).toHaveLength(2);
    expect(list()).toHaveLength(1);
    expect(list()[0]!.blocks).toHaveLength(2);
  });

  it("uses an emergency list the user already has, and leaves what is in it alone", async () => {
    stubGovUk();
    const { run, entry, submitted, list } = makeFakeContext([KOREA, AUSTRIA]);
    const own = structuredClone(entry.snapshot.itinerary.sections.at(-1)!);
    Object.assign(own, {
      id: 77,
      type: "normal",
      heading: "🆘 EMERGENCY & Help",
      blocks: [stay("Clinic", "South Korea")],
    });
    entry.snapshot.itinerary.sections.push(own);
    await run();
    expect(list()).toHaveLength(1);
    expect(list()[0]!.blocks[0]).toEqual(own.blocks[0]);
    expect(list()[0]!.blocks).toHaveLength(3);
    expect(submitted).toHaveLength(1);
  });

  it("tells the agent what to look up next, for each stay, and never to guess", async () => {
    stubGovUk();
    const { run } = makeFakeContext(
      [KOREA],
      [stay("East house", "South Korea"), stay("West house", "South Korea")],
    );
    const { text } = await run();
    expect(text).toContain("East house and West house");
    for (const word of ["hospital", "police station", "embassy", "leave it out"]) {
      expect(text).toContain(word);
    }
  });

  it("saves nothing and says not to guess when the source cannot be reached", async () => {
    stubGovUk("south-korea");
    const { run, submitted } = makeFakeContext([KOREA]);
    const { isError, text } = await run();
    expect(isError).toBe(true);
    expect(text).toContain("South Korea");
    expect(text).toContain("Do not fill in");
    expect(submitted).toHaveLength(0);
  });

  it("adds what it could read and names the country it could not", async () => {
    stubGovUk("austria");
    const { run, list } = makeFakeContext([KOREA, AUSTRIA]);
    const { isError, text } = await run();
    expect(isError).toBeUndefined();
    expect(list()[0]!.blocks).toHaveLength(1);
    expect(text).toMatch(/Austria.*could not be read/);
  });

  it("reports countries in trip order, whichever answer comes first", async () => {
    const delays: Record<string, number> = { "south-korea": 30, austria: 20, japan: 10, france: 0 };
    vi.stubGlobal("fetch", async (url: string) => {
      const slug = url.split("/").pop()!;
      await new Promise((resolve) => setTimeout(resolve, delays[slug]));
      if (slug === "south-korea") return new Response(JSON.stringify(govUkPage("South Korea")));
      if (slug === "austria") return new Response(JSON.stringify(govUkPage("Austria")));
      return new Response("{}", { status: slug === "japan" ? 503 : 404 });
    });
    const more = ["Japan", "France"].map((name, i) => ({ ...AUSTRIA, id: i, name }));
    const { run } = makeFakeContext([KOREA, AUSTRIA, ...more]);
    const { text } = await run();
    const order = ["Added South Korea", "Added Austria", "Japan:", "France:"].map((part) =>
      text.indexOf(part),
    );
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("names the user's own list in what to do next", async () => {
    stubGovUk();
    const { run, entry } = makeFakeContext([KOREA]);
    expect((await run()).text).toContain('section "🆘 Emergency & help"');
    entry.snapshot.itinerary.sections.at(-1)!.heading = "Emergency contacts";
    expect((await run()).text).toContain('section "Emergency contacts"');
  });

  it("asks for a place to stay when it cannot tell the country", async () => {
    const fetchMock = stubGovUk();
    const { run, submitted } = makeFakeContext([]);
    const { isError, text } = await run();
    expect(isError).toBe(true);
    expect(text).toContain("which country");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(submitted).toHaveLength(0);
  });

  it("makes the same edit and reply every time", async () => {
    stubGovUk();
    const runs = [];
    for (let i = 0; i < 5; i++) {
      let id = 0;
      vi.spyOn(Math, "random").mockImplementation(() => ++id / 1000);
      const { run, submitted } = makeFakeContext(
        [KOREA, AUSTRIA],
        [stay("East house", "South Korea")],
      );
      runs.push({ reply: await run(), submitted });
    }
    for (const run of runs) expect(run).toEqual(runs[0]);
  });
});

it("is the last step of every new trip", async () => {
  const rest = {
    geoAutocomplete: async () => [KOREA],
    createTrip: async () => ({ key: "T", title: "Trip to Jeju" }),
  };
  const { content } = await createTrip({ rest } as unknown as AppContext, {
    destination: KOREA.name,
    start_date: "2027-04-17",
    end_date: "2027-04-24",
  });
  expect(content[0]!.text).toContain("wanderlog_add_safety_info");
});
