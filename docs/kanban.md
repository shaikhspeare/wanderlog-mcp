# Kanban

Markers: ✅ done · 🚧 in progress · 📍 next · ⏸️ planned · ❌ dropped

This fork's board starts at upstream 0.3.2 (37 tools). Earlier upstream history is in git log.

## ✅ Phase F0: Foundation fixes

- ✅ MCP annotations on all 37 tools; removals and overwrites marked destructive (`tests/unit/tool-annotations.test.ts`).
- ✅ HTTP mode no longer accepts the cookie in `?token=`; Authorization header only.
- ✅ REST 429 retried up to 3 times, honouring `Retry-After` (capped 30 s), then a `rate_limited` error.
- ✅ `WANDERLOG_LANGUAGE` and a per-call `language` on `wanderlog_search_places`.
- ✅ `docs/` tracked in git again; `api-reference.md` and this board recreated.

## ✅ Phase F1: Live verification

- ✅ `npm run test:integration` on 2026-12-10: 52/55, the 3 failures were test bugs (stale tool-name order, a test reusing a place an earlier test left behind). Fixed; now 61/61 with the F2 suite. All 37 tools called by hand on the "TEST MCP" trip pass.
- ✅ Open protocol questions answered live (details in `api-reference.md`): restore is `POST /api/tripPlans/{key}/restore`; privacy accepts `private`, `friends`, `public` and the server rejects anything else; `add_expense` writes `paidByUserId`/`splitWith`.
- ✅ Found while testing: `add_transit` pinned "… Station Food Court" instead of the station. Endpoint lookup now skips sub-venues the query did not ask for.
- ⏸️ Places added by a common name ("Wat Pho") are stored under the official name ("Wat Phra Chetuphon …"), and later references by the common name fail. Remember the name the user typed.

## ✅ Phase F2: Trip-level and bookings (P1)

- ✅ `wanderlog_update_trip` (title, privacy) via json0 `od/oi` on `title` and `privacy`.
- ✅ `wanderlog_copy_trip`; `wanderlog_delete_trip` needs `confirm_title` and the owner, and writes a backup first; `wanderlog_restore_trip`.
- ✅ `wanderlog_backup_trip` writes the full trip JSON to `WANDERLOG_BACKUP_DIR` (default `~/.wanderlog-mcp/backups/<userId>/`).
- ✅ Collaborators: `wanderlog_list_collaborators`, `wanderlog_invite_collaborators` (≤10 emails per call), `wanderlog_remove_collaborator`, `wanderlog_get_share_link` (view with notes/reservations toggles, or edit).
- ✅ `wanderlog_set_budget`; `paid_by`/`split_with` on add/edit expense; `wanderlog_export_expenses_csv`; `wanderlog_get_budget_summary` (currency conversion with Wanderlog's rates, settle-up).
- ✅ `wanderlog_get_travel_times` (cached routes first, then `allDistanceInfoForPlace/v2`; flags legs that don't fit start/end times).
- ✅ Flights: `wanderlog_add_flight` (schedule lookup via `flightStops`), `wanderlog_update_flight`; removal through `wanderlog_remove_booking`.
- ✅ Hotels and transit: `wanderlog_update_hotel`, `wanderlog_update_transit`, `wanderlog_remove_booking` (also rental cars).
- ⏸️ Not verified live: sending invites and removing a collaborator (the test account has no second user, and an invite emails a real person). Test with an address the user picks.
- ⏸️ Rental car update (`update_car_rental`) — removal works through `wanderlog_remove_booking`.

## ⏸️ Phase F3: P2/P3

- ⏸️ Route optimization (Pro), Google Maps export (Pro), autofill day, add/remove day
- ⏸️ Profile and notification settings
- ⏸️ Migrate to MCP TypeScript SDK v2
- ⏸️ Clean up the 49 `no-explicit-any` lint warnings
