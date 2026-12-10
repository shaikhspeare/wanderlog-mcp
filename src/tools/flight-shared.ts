import { z } from "zod";
import { WanderlogValidationError } from "../errors.js";
import { isValidDate } from "./shared.js";
import { parseFlightCode } from "../resolvers/flight-ref.js";
import type { AirportEndpoint, TripPlan } from "../types.js";
import { isFlightBlock } from "../types.js";

export const airportCodeSchema = z
  .string()
  .regex(/^[A-Za-z]{3}$/, "must be a 3-letter IATA airport code");

export const flightDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const flightTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "must be HH:mm (00:00–23:59)");

const TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAX_LOCAL_TIME_REWIND_MINUTES = 24 * 60;

/**
 * Flight times are local to each airport, so a westbound flight across many
 * time zones can land at an earlier local clock time than it left (SYD 10:00 →
 * LAX 06:00 the same day). No real flight lands more than 24h "earlier" in
 * local terms (the widest UTC offset gap is 26h), so anything beyond that is a
 * typo in the dates rather than a time-zone effect.
 */
export function validateFlightChronology(
  departDate: string,
  departTime: string,
  arriveDate: string,
  arriveTime: string,
): void {
  for (const [label, d] of [
    ["depart_date", departDate],
    ["arrive_date", arriveDate],
  ] as const) {
    if (!isValidDate(d)) {
      throw new WanderlogValidationError(`Invalid ${label}: "${d}". Use YYYY-MM-DD.`);
    }
  }
  for (const [label, t] of [
    ["depart_time", departTime],
    ["arrive_time", arriveTime],
  ] as const) {
    if (!TIME_REGEX.test(t)) {
      throw new WanderlogValidationError(`Invalid ${label}: "${t}". Use HH:mm (00:00–23:59).`);
    }
  }
  const diffMinutes =
    (Date.parse(`${arriveDate}T${arriveTime}:00Z`) -
      Date.parse(`${departDate}T${departTime}:00Z`)) /
    60_000;
  if (diffMinutes < -MAX_LOCAL_TIME_REWIND_MINUTES) {
    throw new WanderlogValidationError(
      `arrive (${arriveDate} ${arriveTime}) is more than 24 hours before depart (${departDate} ${departTime}), which no time-zone difference can explain.`,
      "Check the arrival date — times are local to each airport.",
    );
  }
}

type Airline = { iata?: string; name?: string };
type Airport = NonNullable<AirportEndpoint["airport"]>;

/**
 * Builds the flightInfo airline + number from free-form input. A 2-character
 * airline input is treated as an IATA code; anything longer as a name. A code
 * prefix on the flight number ("UA3553") fills in or must agree with the IATA.
 * Names/codes already used by another flight in the trip are reused so the
 * block carries the same metadata Wanderlog attached to imported flights.
 */
export function resolveFlightIdentity(
  trip: TripPlan,
  airlineInput: string,
  flightNumberInput: string,
): { airline: Airline; number: number | string } {
  const trimmed = airlineInput.trim();
  const airline: Airline = /^[A-Za-z0-9]{2}$/.test(trimmed)
    ? { iata: trimmed.toUpperCase() }
    : { name: trimmed };

  const code = parseFlightCode(flightNumberInput);
  if (!code) {
    throw new WanderlogValidationError(
      `Invalid flight_number: "${flightNumberInput}". Use the number with an optional airline code, e.g. "3553" or "UA3553".`,
    );
  }
  if (code.airline) {
    const prefix = code.airline.toUpperCase();
    if (airline.iata && airline.iata !== prefix) {
      throw new WanderlogValidationError(
        `flight_number "${flightNumberInput}" has airline code ${prefix}, but airline is ${airline.iata}.`,
      );
    }
    airline.iata = prefix;
  }

  const known = knownAirlines(trip);
  if (airline.iata && !airline.name) {
    const name = known.find((a) => a.iata === airline.iata)?.name;
    if (name) airline.name = name;
  } else if (airline.name && !airline.iata) {
    const iata = known.find((a) => a.name?.toLowerCase() === airline.name!.toLowerCase())?.iata;
    if (iata) airline.iata = iata;
  }

  const number = /^\d+$/.test(code.number) ? Number.parseInt(code.number, 10) : code.number;
  return { airline: orderAirline(airline), number };
}

/** Airport object for an IATA code, reusing name/city from another flight in the trip. */
export function resolveAirport(trip: TripPlan, iata: string): Airport {
  const upper = iata.toUpperCase();
  for (const section of trip.itinerary.sections) {
    for (const block of section.blocks) {
      if (!isFlightBlock(block)) continue;
      for (const endpoint of [block.depart, block.arrive]) {
        const airport = endpoint?.airport;
        if (airport?.iata?.toUpperCase() === upper && (airport.name || airport.cityName)) {
          return structuredClone(airport);
        }
      }
    }
  }
  return { iata: upper };
}

function knownAirlines(trip: TripPlan): Airline[] {
  const airlines: Airline[] = [];
  for (const section of trip.itinerary.sections) {
    for (const block of section.blocks) {
      if (isFlightBlock(block) && block.flightInfo?.airline) {
        airlines.push(block.flightInfo.airline);
      }
    }
  }
  return airlines;
}

function orderAirline(airline: Airline): Airline {
  const ordered: Airline = {};
  if (airline.iata) ordered.iata = airline.iata;
  if (airline.name) ordered.name = airline.name;
  return ordered;
}
