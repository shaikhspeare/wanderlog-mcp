import { describe, expect, it } from "vitest";
import { hasName } from "../../src/resolvers/names.ts";

describe("hasName", () => {
  it.each([
    ["lotte hotel jeju", "LOTTE HOTEL JEJU", ""],
    ["Pasteis de Belem", "Pastéis de Belém", "Rua de Belém, Lisbon, Portugal"],
    ["Sagrada Família, Barcelona", "Sagrada Familia", "Carrer de Mallorca, Barcelona, Spain"],
    ["Mamas On Washington Square", "Mama's On Washington Square", ""],
    ["San Jose, California", "San Jose", "California, United States"],
    ["성산일출봉", "성산일출봉", "서귀포시"],
    ["東京タワー", "東京タワー", ""],
    ["Bora Bora", "Bora Bora", "French Polynesia"],
  ])("%j is %j (%s)", (asked, name, where) => {
    expect(hasName(asked, name, where)).toBe(true);
  });

  it.each([
    ["Lotte Hotel Jeju", "LOTTE City Hotel Jeju", "Doryeong-ro, Jeju-si"],
    ["Seongsan Ilchulbong", "Seongsan Ilchulbong Pension", ""],
    ["Lotte Hotel Jeju Airport", "LOTTE HOTEL JEJU", "Seogwipo-si, Jeju-do"],
    ["Tapas Bar", "Restaurante La Fresca", "Barcelona, Spain"],
    ["Jeju City", "Cebu City", "Cebu Island, Philippines"],
    ["Jeju City", "Jeju", "Jeju Island, South Korea"],
    ["Baden", "Baden-Baden", "Germany"],
    ["Anything", "", "Anything"],
    ["...", "Dot", ""],
  ])("%j is not %j (%s)", (asked, name, where) => {
    expect(hasName(asked, name, where)).toBe(false);
  });
});
