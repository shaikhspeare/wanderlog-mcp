import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppContext } from "../../src/context.ts";
import { buildServer } from "../../src/server.ts";

describe("tool annotations", () => {
  let client: Client;
  let server: ReturnType<typeof buildServer>;

  beforeEach(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    server = buildServer({} as AppContext);
    client = new Client({ name: "annotations-test", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
  });

  it("gives every tool all four hints", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const a = tool.annotations ?? {};
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
        expect(typeof (a as Record<string, unknown>)[hint], `${tool.name}.${hint}`).toBe("boolean");
      }
    }
  });

  it("marks removals and overwrites as destructive", async () => {
    const { tools } = await client.listTools();
    const destructive = new Set(
      tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name),
    );
    for (const name of [
      "wanderlog_remove_place",
      "wanderlog_remove_note",
      "wanderlog_remove_expense",
      "wanderlog_remove_journal",
      "wanderlog_delete_section",
      "wanderlog_update_trip_dates",
      "wanderlog_edit_note",
      "wanderlog_edit_expense",
      "wanderlog_edit_journal",
      "wanderlog_delete_trip",
      "wanderlog_remove_collaborator",
      "wanderlog_remove_booking",
      "wanderlog_update_trip",
      "wanderlog_set_budget",
      "wanderlog_update_flight",
      "wanderlog_update_hotel",
      "wanderlog_update_transit",
    ]) {
      expect(destructive.has(name), name).toBe(true);
    }
  });

  it("never marks a read-only tool as destructive", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      if (tool.annotations?.readOnlyHint) {
        expect(tool.annotations.destructiveHint, tool.name).toBe(false);
      }
    }
  });
});
