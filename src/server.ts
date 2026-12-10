import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppContext } from "./context.js";
import { VERSION } from "./version.js";
import {
  addChecklist,
  addChecklistDescription,
  addChecklistInputSchema,
} from "./tools/add-checklist.js";
import { addExpense, addExpenseDescription, addExpenseInputSchema } from "./tools/add-expense.js";
import {
  annotatePlace,
  annotatePlaceDescription,
  annotatePlaceInputSchema,
} from "./tools/annotate-place.js";
import { addHotel, addHotelDescription, addHotelInputSchema } from "./tools/add-hotel.js";
import { addNote, addNoteDescription, addNoteInputSchema } from "./tools/add-note.js";
import { addPlace, addPlaceDescription, addPlaceInputSchema } from "./tools/add-place.js";
import { createTrip, createTripDescription, createTripInputSchema } from "./tools/create-trip.js";
import { getTrip, getTripDescription, getTripInputSchema } from "./tools/get-trip.js";
import { getTripUrl, getTripUrlDescription, getTripUrlInputSchema } from "./tools/get-trip-url.js";
import {
  getTripForwardingEmail,
  getTripForwardingEmailDescription,
  getTripForwardingEmailInputSchema,
} from "./tools/get-trip-forwarding-email.js";
import { listTrips, listTripsDescription, listTripsInputSchema } from "./tools/list-trips.js";
import {
  removePlace,
  removePlaceDescription,
  removePlaceInputSchema,
} from "./tools/remove-place.js";
import { moveBlock, moveBlockDescription, moveBlockInputSchema } from "./tools/move-block.js";
import {
  searchPlaces,
  searchPlacesDescription,
  searchPlacesInputSchema,
} from "./tools/search-places.js";
import {
  searchHotels,
  searchHotelsDescription,
  searchHotelsInputSchema,
} from "./tools/search-hotels.js";
import {
  updateTripDates,
  updateTripDatesDescription,
  updateTripDatesInputSchema,
} from "./tools/update-trip-dates.js";
import { renameDay, renameDayDescription, renameDayInputSchema } from "./tools/rename-day.js";
import { editNote, editNoteDescription, editNoteInputSchema } from "./tools/edit-note.js";
import {
  setChecklistItem,
  setChecklistItemDescription,
  setChecklistItemInputSchema,
} from "./tools/set-checklist-item.js";
import { removeNote, removeNoteDescription, removeNoteInputSchema } from "./tools/remove-note.js";
import {
  listExpenses,
  listExpensesDescription,
  listExpensesInputSchema,
} from "./tools/list-expenses.js";
import {
  removeExpense,
  removeExpenseDescription,
  removeExpenseInputSchema,
} from "./tools/remove-expense.js";
import {
  editExpense,
  editExpenseDescription,
  editExpenseInputSchema,
} from "./tools/edit-expense.js";
import {
  searchGuides,
  searchGuidesDescription,
  searchGuidesInputSchema,
} from "./tools/search-guides.js";
import { getGuide, getGuideDescription, getGuideInputSchema } from "./tools/get-guide.js";
import {
  listJournal,
  listJournalDescription,
  listJournalInputSchema,
} from "./tools/list-journal.js";
import { addJournal, addJournalDescription, addJournalInputSchema } from "./tools/add-journal.js";
import {
  editJournal,
  editJournalDescription,
  editJournalInputSchema,
} from "./tools/edit-journal.js";
import {
  removeJournal,
  removeJournalDescription,
  removeJournalInputSchema,
} from "./tools/remove-journal.js";
import { addSection, addSectionDescription, addSectionInputSchema } from "./tools/add-section.js";
import {
  updateSection,
  updateSectionDescription,
  updateSectionInputSchema,
} from "./tools/update-section.js";
import {
  deleteSection,
  deleteSectionDescription,
  deleteSectionInputSchema,
} from "./tools/delete-section.js";
import { movePlace, movePlaceDescription, movePlaceInputSchema } from "./tools/move-place.js";
import {
  reorderPlaces,
  reorderPlacesDescription,
  reorderPlacesInputSchema,
} from "./tools/reorder-places.js";
import {
  reorderSections,
  reorderSectionsDescription,
  reorderSectionsInputSchema,
} from "./tools/reorder-sections.js";
import { addTransit, addTransitDescription, addTransitInputSchema } from "./tools/add-transit.js";
import {
  addCarRental,
  addCarRentalDescription,
  addCarRentalInputSchema,
} from "./tools/add-car-rental.js";
import { updateTrip, updateTripDescription, updateTripInputSchema } from "./tools/update-trip.js";
import { backupTrip, backupTripDescription, backupTripInputSchema } from "./tools/backup-trip.js";
import { copyTrip, copyTripDescription, copyTripInputSchema } from "./tools/copy-trip.js";
import { deleteTrip, deleteTripDescription, deleteTripInputSchema } from "./tools/delete-trip.js";
import {
  restoreTrip,
  restoreTripDescription,
  restoreTripInputSchema,
} from "./tools/restore-trip.js";
import {
  listCollaborators,
  listCollaboratorsDescription,
  listCollaboratorsInputSchema,
} from "./tools/list-collaborators.js";
import {
  inviteCollaborators,
  inviteCollaboratorsDescription,
  inviteCollaboratorsInputSchema,
} from "./tools/invite-collaborators.js";
import {
  removeCollaborator,
  removeCollaboratorDescription,
  removeCollaboratorInputSchema,
} from "./tools/remove-collaborator.js";
import {
  getShareLink,
  getShareLinkDescription,
  getShareLinkInputSchema,
} from "./tools/get-share-link.js";
import { setBudget, setBudgetDescription, setBudgetInputSchema } from "./tools/set-budget.js";
import {
  exportExpensesCsv,
  exportExpensesCsvDescription,
  exportExpensesCsvInputSchema,
} from "./tools/export-expenses-csv.js";
import {
  budgetSummary,
  budgetSummaryDescription,
  budgetSummaryInputSchema,
} from "./tools/budget-summary.js";
import {
  getTravelTimes,
  getTravelTimesDescription,
  getTravelTimesInputSchema,
} from "./tools/get-travel-times.js";
import { addFlight, addFlightDescription, addFlightInputSchema } from "./tools/add-flight.js";
import {
  updateFlight,
  updateFlightDescription,
  updateFlightInputSchema,
} from "./tools/update-flight.js";
import {
  updateHotel,
  updateHotelDescription,
  updateHotelInputSchema,
} from "./tools/update-hotel.js";
import {
  updateTransit,
  updateTransitDescription,
  updateTransitInputSchema,
} from "./tools/update-transit.js";
import {
  removeBooking,
  removeBookingDescription,
  removeBookingInputSchema,
} from "./tools/remove-booking.js";

const AUTH_ERROR_RESPONSE = {
  content: [
    {
      type: "text" as const,
      text: "Authentication required. Update WANDERLOG_COOKIE with a valid connect.sid cookie from wanderlog.com and restart the server.",
    },
  ],
  isError: true,
};

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: { type: "text"; text: string }[];
  isError?: boolean;
}>;

const lazyAuthAttempts = new WeakMap<AppContext, Promise<boolean>>();

async function ensureAuthenticated(ctx: AppContext): Promise<boolean> {
  if (ctx.authenticated) return true;

  let attempt = lazyAuthAttempts.get(ctx);
  if (!attempt) {
    attempt = ctx.rest
      .getUser()
      .then((user) => {
        ctx.userId = user.id;
        ctx.authenticated = true;
        return true;
      })
      .catch(() => false);
    lazyAuthAttempts.set(ctx, attempt);
  }

  return attempt;
}

export function requireAuth(ctx: AppContext, handler: ToolHandler) {
  return async (args: Record<string, unknown>) => {
    if (!(await ensureAuthenticated(ctx))) return AUTH_ERROR_RESPONSE;
    return handler(args);
  };
}

const SERVER_INSTRUCTIONS = `
You are connected to Wanderdog, an MCP server for building Wanderlog trip itineraries.

When a user asks you to create an itinerary or plan a trip, build it in full — not just a list
of places. A complete itinerary uses these building blocks:

  1. wanderlog_add_place — 3-5 places per day (attractions, restaurants, activities).
     ALWAYS use the "note" parameter to attach practical context directly to the place: how to
     get there, what to order, booking tips, opening hours. ALWAYS use "start_time" and
     "end_time" to schedule each place (e.g. start_time: "09:00", end_time: "10:30").
     This is one tool call instead of two — faster and the note lives on the place itself.
  2. wanderlog_add_note — use ONLY for freestanding commentary between places: neighborhood
     context, multi-stop transit directions, or day-level tips not about a specific place.
     Do NOT use add_note for per-place context — use the "note" param on add_place instead.
  3. wanderlog_add_hotel — one hotel block covering the full stay. When the user wants to
     compare hotels by price or filter by amenities/rating, call wanderlog_search_hotels
     FIRST — it returns ranked offers across airbnb/expedia/google/kayak with per-vendor
     deal comparison and a faceted available_filters block — then pass the chosen hotel
     name to wanderlog_add_hotel.
  4. wanderlog_add_checklist — at least one pre-trip checklist (visa, currency, offline maps,
     return ticket, travel insurance) and per-day checklists for days that need advance prep
  5. wanderlog_add_expense — add estimated costs for meals, entrance fees, transport passes.
     Link each expense to its place for budget tracking.
  6. wanderlog_annotate_place — update an existing place with a note, start/end time, or both.
  7. wanderlog_search_guides + wanderlog_get_guide — when the user wants inspiration ("give
     me an itinerary I can copy", "what guides exist for Vietnam"), call search_guides FIRST
     to list curated user-written guides for the destination, then get_guide with the chosen
     guide_key to read the full content. Use this for OTHER people's published guides; for
     your own trips use wanderlog_get_trip.
  8. wanderlog_add_transit — ferry / bus / train legs between places (carrier, from/to, dates,
     times). wanderlog_add_car_rental — a rental car with pick-up and drop-off locations/times.
  9. wanderlog_move_place moves an existing place between a list and day without losing
     metadata; wanderlog_reorder_places changes its position within one container.
     wanderlog_reorder_sections changes the relative order of custom lists. Never guess when
     a place or section reference is ambiguous — refine the reference first.

Example add_place call with all features:
  wanderlog_add_place(trip_key, place: "Sensō-ji", day: "day 1",
    note: "Arrive before 9am to avoid crowds. Free entry. The Nakamise shopping street
    leading to the temple is great for souvenirs and snacks.",
    start_time: "08:30", end_time: "10:00")

Places without notes and times are just pins on a map. Rich places make an itinerary useful.

SAFETY: wanderlog_delete_trip, wanderlog_remove_booking, wanderlog_remove_collaborator and
wanderlog_invite_collaborators (sends real emails) need the user's explicit go-ahead first. Before a
large rework of a trip, call wanderlog_backup_trip or wanderlog_copy_trip.

JOURNALING (a trip's travelogue of places the user actually visited):
  wanderlog_list_journal / add_journal / edit_journal / remove_journal manage the journal.
  A journal stop is a place + date/time + a text entry (the user's notes about visiting it).
  - wanderlog_add_journal first REUSES a place already in the trip (an itinerary place or an
    existing journal stop) and dates the new stop to the day that place is scheduled on.
  - If the place is NOT in the trip yet, add_journal does NOT add it silently — it returns a
    prompt. ASK the user whether to add it to their itinerary first (wanderlog_add_place, on the
    right day) or to journal it as a new place with allow_new_place: true. Don't pass
    allow_new_place on the user's behalf without asking.
  - Select a stop to edit/remove by a substring of its title (matching ignores case and accents).
    wanderlog_edit_journal can also set the trip-level journal summary via new_summary.
`.trim();

export function buildServer(ctx: AppContext): McpServer {
  const server = new McpServer(
    { name: "wanderlog-mcp", version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "wanderlog_list_trips",
    {
      title: "List Wanderlog trips",
      description: listTripsDescription,
      inputSchema: listTripsInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => listTrips(ctx, args as Parameters<typeof listTrips>[1])),
  );

  server.registerTool(
    "wanderlog_get_trip",
    {
      title: "Get a Wanderlog trip",
      description: getTripDescription,
      inputSchema: getTripInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => getTrip(ctx, args as Parameters<typeof getTrip>[1])),
  );

  server.registerTool(
    "wanderlog_get_trip_url",
    {
      title: "Get the wanderlog.com URL for a trip",
      description: getTripUrlDescription,
      inputSchema: getTripUrlInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => getTripUrl(ctx, args as Parameters<typeof getTripUrl>[1])),
  );

  server.registerTool(
    "wanderlog_get_trip_forwarding_email",
    {
      title: "Get a trip's email-import address",
      description: getTripForwardingEmailDescription,
      inputSchema: getTripForwardingEmailInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      getTripForwardingEmail(ctx, args as Parameters<typeof getTripForwardingEmail>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_search_places",
    {
      title: "Search places near a Wanderlog trip",
      description: searchPlacesDescription,
      inputSchema: searchPlacesInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    requireAuth(ctx, async (args) => searchPlaces(ctx, args as Parameters<typeof searchPlaces>[1])),
  );

  server.registerTool(
    "wanderlog_search_guides",
    {
      title: "Search Wanderlog travel guides",
      description: searchGuidesDescription,
      inputSchema: searchGuidesInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    requireAuth(ctx, async (args) => searchGuides(ctx, args as Parameters<typeof searchGuides>[1])),
  );

  server.registerTool(
    "wanderlog_get_guide",
    {
      title: "Read a Wanderlog travel guide",
      description: getGuideDescription,
      inputSchema: getGuideInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    requireAuth(ctx, async (args) => getGuide(ctx, args as Parameters<typeof getGuide>[1])),
  );

  server.registerTool(
    "wanderlog_search_hotels",
    {
      title: "Search hotels for a destination",
      description: searchHotelsDescription,
      inputSchema: searchHotelsInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    requireAuth(ctx, async (args) => searchHotels(ctx, args as Parameters<typeof searchHotels>[1])),
  );

  server.registerTool(
    "wanderlog_create_trip",
    {
      title: "Create a Wanderlog trip",
      description: createTripDescription,
      inputSchema: createTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => createTrip(ctx, args as Parameters<typeof createTrip>[1])),
  );

  server.registerTool(
    "wanderlog_add_place",
    {
      title: "Add a place to a Wanderlog trip",
      description: addPlaceDescription,
      inputSchema: addPlaceInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addPlace(ctx, args as Parameters<typeof addPlace>[1])),
  );

  server.registerTool(
    "wanderlog_add_hotel",
    {
      title: "Add a hotel booking to a Wanderlog trip",
      description: addHotelDescription,
      inputSchema: addHotelInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addHotel(ctx, args as Parameters<typeof addHotel>[1])),
  );

  server.registerTool(
    "wanderlog_add_note",
    {
      title: "Add a note to a Wanderlog trip",
      description: addNoteDescription,
      inputSchema: addNoteInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addNote(ctx, args as Parameters<typeof addNote>[1])),
  );

  server.registerTool(
    "wanderlog_add_checklist",
    {
      title: "Add a checklist to a Wanderlog trip",
      description: addChecklistDescription,
      inputSchema: addChecklistInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addChecklist(ctx, args as Parameters<typeof addChecklist>[1])),
  );

  server.registerTool(
    "wanderlog_annotate_place",
    {
      title: "Update a place with notes, times, or both",
      description: annotatePlaceDescription,
      inputSchema: annotatePlaceInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      annotatePlace(ctx, args as Parameters<typeof annotatePlace>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_add_expense",
    {
      title: "Add a budget expense to a Wanderlog trip",
      description: addExpenseDescription,
      inputSchema: addExpenseInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addExpense(ctx, args as Parameters<typeof addExpense>[1])),
  );

  server.registerTool(
    "wanderlog_list_expenses",
    {
      title: "List budget expenses on a Wanderlog trip",
      description: listExpensesDescription,
      inputSchema: listExpensesInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => listExpenses(ctx, args as Parameters<typeof listExpenses>[1])),
  );

  server.registerTool(
    "wanderlog_remove_expense",
    {
      title: "Remove a budget expense from a Wanderlog trip",
      description: removeExpenseDescription,
      inputSchema: removeExpenseInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      removeExpense(ctx, args as Parameters<typeof removeExpense>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_edit_expense",
    {
      title: "Edit a budget expense on a Wanderlog trip",
      description: editExpenseDescription,
      inputSchema: editExpenseInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => editExpense(ctx, args as Parameters<typeof editExpense>[1])),
  );

  server.registerTool(
    "wanderlog_remove_place",
    {
      title: "Remove a place from a Wanderlog trip",
      description: removePlaceDescription,
      inputSchema: removePlaceInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => removePlace(ctx, args as Parameters<typeof removePlace>[1])),
  );

  server.registerTool(
    "wanderlog_move_block",
    {
      title: "Move a block within its itinerary section",
      description: moveBlockDescription,
      inputSchema: moveBlockInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => moveBlock(ctx, args as Parameters<typeof moveBlock>[1])),
  );

  server.registerTool(
    "wanderlog_edit_note",
    {
      title: "Edit note content in a Wanderlog trip",
      description: editNoteDescription,
      inputSchema: editNoteInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => editNote(ctx, args as Parameters<typeof editNote>[1])),
  );

  server.registerTool(
    "wanderlog_set_checklist_item",
    {
      title: "Tick or untick a checklist item in a Wanderlog trip",
      description: setChecklistItemDescription,
      inputSchema: setChecklistItemInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      setChecklistItem(ctx, args as Parameters<typeof setChecklistItem>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_remove_note",
    {
      title: "Remove a note from a Wanderlog trip",
      description: removeNoteDescription,
      inputSchema: removeNoteInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => removeNote(ctx, args as Parameters<typeof removeNote>[1])),
  );

  server.registerTool(
    "wanderlog_update_trip_dates",
    {
      title: "Update a Wanderlog trip's date range",
      description: updateTripDatesDescription,
      inputSchema: updateTripDatesInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      updateTripDates(ctx, args as Parameters<typeof updateTripDates>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_rename_day",
    {
      title: "Rename a day heading in a Wanderlog trip",
      description: renameDayDescription,
      inputSchema: renameDayInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => renameDay(ctx, args as Parameters<typeof renameDay>[1])),
  );

  server.registerTool(
    "wanderlog_list_journal",
    {
      title: "List journal stops in a Wanderlog trip",
      description: listJournalDescription,
      inputSchema: listJournalInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => listJournal(ctx, args as Parameters<typeof listJournal>[1])),
  );

  server.registerTool(
    "wanderlog_add_journal",
    {
      title: "Add a journal stop to a Wanderlog trip",
      description: addJournalDescription,
      inputSchema: addJournalInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addJournal(ctx, args as Parameters<typeof addJournal>[1])),
  );

  server.registerTool(
    "wanderlog_edit_journal",
    {
      title: "Edit a journal stop or summary in a Wanderlog trip",
      description: editJournalDescription,
      inputSchema: editJournalInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => editJournal(ctx, args as Parameters<typeof editJournal>[1])),
  );

  server.registerTool(
    "wanderlog_remove_journal",
    {
      title: "Remove a journal stop from a Wanderlog trip",
      description: removeJournalDescription,
      inputSchema: removeJournalInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      removeJournal(ctx, args as Parameters<typeof removeJournal>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_add_section",
    {
      title: "Add a custom section to a Wanderlog trip",
      description: addSectionDescription,
      inputSchema: addSectionInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addSection(ctx, args as Parameters<typeof addSection>[1])),
  );

  server.registerTool(
    "wanderlog_update_section",
    {
      title: "Rename a custom section in a Wanderlog trip",
      description: updateSectionDescription,
      inputSchema: updateSectionInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      updateSection(ctx, args as Parameters<typeof updateSection>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_delete_section",
    {
      title: "Delete a custom section from a Wanderlog trip",
      description: deleteSectionDescription,
      inputSchema: deleteSectionInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      deleteSection(ctx, args as Parameters<typeof deleteSection>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_move_place",
    {
      title: "Move a place to another list or day",
      description: movePlaceDescription,
      inputSchema: movePlaceInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => movePlace(ctx, args as Parameters<typeof movePlace>[1])),
  );

  server.registerTool(
    "wanderlog_reorder_places",
    {
      title: "Reorder places within a list or day",
      description: reorderPlacesDescription,
      inputSchema: reorderPlacesInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      reorderPlaces(ctx, args as Parameters<typeof reorderPlaces>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_reorder_sections",
    {
      title: "Reorder custom lists",
      description: reorderSectionsDescription,
      inputSchema: reorderSectionsInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      reorderSections(ctx, args as Parameters<typeof reorderSections>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_add_transit",
    {
      title: "Add a ferry, bus, or train leg",
      description: addTransitDescription,
      inputSchema: addTransitInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addTransit(ctx, args as Parameters<typeof addTransit>[1])),
  );

  server.registerTool(
    "wanderlog_add_car_rental",
    {
      title: "Add a rental car",
      description: addCarRentalDescription,
      inputSchema: addCarRentalInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addCarRental(ctx, args as Parameters<typeof addCarRental>[1])),
  );

  server.registerTool(
    "wanderlog_update_trip",
    {
      title: "Rename a trip or change its privacy",
      description: updateTripDescription,
      inputSchema: updateTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => updateTrip(ctx, args as Parameters<typeof updateTrip>[1])),
  );

  server.registerTool(
    "wanderlog_backup_trip",
    {
      title: "Save a JSON backup of a trip",
      description: backupTripDescription,
      inputSchema: backupTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => backupTrip(ctx, args as Parameters<typeof backupTrip>[1])),
  );

  server.registerTool(
    "wanderlog_copy_trip",
    {
      title: "Copy a Wanderlog trip",
      description: copyTripDescription,
      inputSchema: copyTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => copyTrip(ctx, args as Parameters<typeof copyTrip>[1])),
  );

  server.registerTool(
    "wanderlog_delete_trip",
    {
      title: "Delete a Wanderlog trip (to trash)",
      description: deleteTripDescription,
      inputSchema: deleteTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => deleteTrip(ctx, args as Parameters<typeof deleteTrip>[1])),
  );

  server.registerTool(
    "wanderlog_restore_trip",
    {
      title: "Restore a deleted trip",
      description: restoreTripDescription,
      inputSchema: restoreTripInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => restoreTrip(ctx, args as Parameters<typeof restoreTrip>[1])),
  );

  server.registerTool(
    "wanderlog_list_collaborators",
    {
      title: "List a trip's collaborators and invites",
      description: listCollaboratorsDescription,
      inputSchema: listCollaboratorsInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      listCollaborators(ctx, args as Parameters<typeof listCollaborators>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_invite_collaborators",
    {
      title: "Email invites to edit a trip",
      description: inviteCollaboratorsDescription,
      inputSchema: inviteCollaboratorsInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    requireAuth(ctx, async (args) =>
      inviteCollaborators(ctx, args as Parameters<typeof inviteCollaborators>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_remove_collaborator",
    {
      title: "Remove a collaborator from a trip",
      description: removeCollaboratorDescription,
      inputSchema: removeCollaboratorInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      removeCollaborator(ctx, args as Parameters<typeof removeCollaborator>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_get_share_link",
    {
      title: "Get a view or edit link for sharing a trip",
      description: getShareLinkDescription,
      inputSchema: getShareLinkInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => getShareLink(ctx, args as Parameters<typeof getShareLink>[1])),
  );

  server.registerTool(
    "wanderlog_set_budget",
    {
      title: "Set a trip's budget limit",
      description: setBudgetDescription,
      inputSchema: setBudgetInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => setBudget(ctx, args as Parameters<typeof setBudget>[1])),
  );

  server.registerTool(
    "wanderlog_export_expenses_csv",
    {
      title: "Export a trip's expenses as CSV",
      description: exportExpensesCsvDescription,
      inputSchema: exportExpensesCsvInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      exportExpensesCsv(ctx, args as Parameters<typeof exportExpensesCsv>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_get_budget_summary",
    {
      title: "Summarise a trip's budget and balances",
      description: budgetSummaryDescription,
      inputSchema: budgetSummaryInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      budgetSummary(ctx, args as Parameters<typeof budgetSummary>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_get_travel_times",
    {
      title: "Travel times between places in a trip",
      description: getTravelTimesDescription,
      inputSchema: getTravelTimesInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      getTravelTimes(ctx, args as Parameters<typeof getTravelTimes>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_add_flight",
    {
      title: "Add a flight to a trip",
      description: addFlightDescription,
      inputSchema: addFlightInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => addFlight(ctx, args as Parameters<typeof addFlight>[1])),
  );

  server.registerTool(
    "wanderlog_update_flight",
    {
      title: "Change a flight in a trip",
      description: updateFlightDescription,
      inputSchema: updateFlightInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => updateFlight(ctx, args as Parameters<typeof updateFlight>[1])),
  );

  server.registerTool(
    "wanderlog_update_hotel",
    {
      title: "Change a hotel booking in a trip",
      description: updateHotelDescription,
      inputSchema: updateHotelInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) => updateHotel(ctx, args as Parameters<typeof updateHotel>[1])),
  );

  server.registerTool(
    "wanderlog_update_transit",
    {
      title: "Change a train, bus or ferry leg",
      description: updateTransitDescription,
      inputSchema: updateTransitInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      updateTransit(ctx, args as Parameters<typeof updateTransit>[1]),
    ),
  );

  server.registerTool(
    "wanderlog_remove_booking",
    {
      title: "Remove a flight, hotel, transit leg or rental car",
      description: removeBookingDescription,
      inputSchema: removeBookingInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    requireAuth(ctx, async (args) =>
      removeBooking(ctx, args as Parameters<typeof removeBooking>[1]),
    ),
  );

  return server;
}
