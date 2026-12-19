import { z } from "zod";
import type { AppContext } from "../context.js";
import { WanderlogError } from "../errors.js";
import type { AirportEndpoint } from "../types.js";
import {
  airportCodeSchema,
  flightDateSchema,
  flightTimeSchema,
  resolveAirport,
  resolveFlightIdentity,
  validateFlightChronology,
} from "./flight-shared.js";
import { buildFlightBlock, requireUserId, sectionInsertOp, submitOp } from "./shared.js";

export const addFlightInputSchema = {
  trip_key: z.string().min(1).describe("The trip to add the flight to."),
  airline: z
    .string()
    .min(1)
    .max(100)
    .describe(
      "Airline as a 2-character IATA code ('UA', 'DL', 'B6') or its name ('United Airlines').",
    ),
  flight_number: z
    .string()
    .min(1)
    .max(12)
    .describe("Flight number, with or without the airline code: '3553', 'UA3553' or 'UA 3553'."),
  depart_airport: airportCodeSchema.describe("Departure airport IATA code, e.g. 'EWR'."),
  depart_date: flightDateSchema.describe("Departure date (local to the departure airport)."),
  depart_time: flightTimeSchema.describe("Departure time, 24h, local to the departure airport."),
  arrive_airport: airportCodeSchema.describe("Arrival airport IATA code, e.g. 'YYZ'."),
  arrive_date: flightDateSchema.describe("Arrival date (local to the arrival airport)."),
  arrive_time: flightTimeSchema.describe("Arrival time, 24h, local to the arrival airport."),
  confirmation_number: z.string().optional().describe("Booking/confirmation number (optional)."),
  notes: z.string().optional().describe("Free-text notes shown on the flight (optional)."),
};

export const addFlightDescription = `
Adds a flight to a Wanderlog trip's "Flights" section, which is created automatically if
absent. Airports are given as IATA codes; dates and times are local to each airport, exactly as
printed on the booking. An overnight flight arrives on a later date — set arrive_date
accordingly. Airline and airport names are filled in only when another flight in the trip
already uses the same code; otherwise the flight shows IATA codes only.

Returns confirmation with the flight, route, and departure time.
`.trim();

type Args = {
  trip_key: string;
  airline: string;
  flight_number: string;
  depart_airport: string;
  depart_date: string;
  depart_time: string;
  arrive_airport: string;
  arrive_date: string;
  arrive_time: string;
  confirmation_number?: string;
  notes?: string;
};

export async function addFlight(
  ctx: AppContext,
  args: Args,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  try {
    validateFlightChronology(
      args.depart_date,
      args.depart_time,
      args.arrive_date,
      args.arrive_time,
    );

    const userId = requireUserId(ctx);

    const result = await submitOp(ctx, args.trip_key, async (lockedEntry, submit) => {
      const trip = lockedEntry.snapshot;
      const { airline, number } = resolveFlightIdentity(trip, args.airline, args.flight_number);
      const depart: AirportEndpoint = {
        date: args.depart_date,
        time: args.depart_time,
        airport: resolveAirport(trip, args.depart_airport),
      };
      const arrive: AirportEndpoint = {
        date: args.arrive_date,
        time: args.arrive_time,
        airport: resolveAirport(trip, args.arrive_airport),
      };
      const block = buildFlightBlock(userId, {
        airline,
        number,
        depart,
        arrive,
        confirmationNumber: args.confirmation_number,
        notes: args.notes,
      });
      await submit([sectionInsertOp(trip, "flights", block)]);
      const label = [airline.iata ?? airline.name, number].join(" ");
      return { tripTitle: trip.title, label };
    });

    const text = `Added flight ${result.label} to "${result.tripTitle}" · ${args.depart_airport.toUpperCase()} → ${args.arrive_airport.toUpperCase()} · ${args.depart_date} ${args.depart_time} → ${args.arrive_date} ${args.arrive_time}.`;
    return { content: [{ type: "text", text }] };
  } catch (err) {
    const msg =
      err instanceof WanderlogError
        ? err.toUserMessage()
        : `Unexpected error: ${(err as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
