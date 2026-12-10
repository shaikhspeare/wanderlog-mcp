# Kanban

Markers: ✅ done · 🚧 in progress · 📍 next · ⏸️ planned · ❌ dropped

This fork's board starts at upstream 0.3.2 (37 tools). Earlier upstream history is in git log.

## ✅ Phase F0: Foundation fixes

- ✅ MCP annotations on all 37 tools; removals and overwrites marked destructive (`tests/unit/tool-annotations.test.ts`).
- ✅ HTTP mode no longer accepts the cookie in `?token=`; Authorization header only.
- ✅ REST 429 retried up to 3 times, honouring `Retry-After` (capped 30 s), then a `rate_limited` error.
- ✅ `WANDERLOG_LANGUAGE` and a per-call `language` on `wanderlog_search_places`.
- ✅ `docs/` tracked in git again; `api-reference.md` and this board recreated.

## 📍 Phase F1: Live verification

- 📍 Run `npm run test:integration` and call every tool on a dedicated "TEST MCP" trip; record pass/fail here.
- ⏸️ Verify open protocol questions: restore-trip endpoint, privacy enum values, how far `add_expense` goes.

## ⏸️ Phase F2: Trip-level and bookings (P1)

- ⏸️ `wanderlog_update_trip` (title, privacy)
- ⏸️ `wanderlog_copy_trip`; `wanderlog_delete_trip` with explicit confirmation
- ⏸️ `wanderlog_backup_trip` (JSON export of the full trip before big edits)
- ⏸️ Collaborators: invite, list invites, remove, share link (view or edit)
- ⏸️ `wanderlog_set_budget`; paid-by and split on expenses; `wanderlog_export_expenses_csv`; budget summary
- ⏸️ `wanderlog_get_travel_times`
- ⏸️ Flights: add, update, remove
- ⏸️ Hotels and transit: update, remove

## ⏸️ Phase F3: P2/P3

- ⏸️ Route optimization (Pro), Google Maps export (Pro), autofill day, add/remove day
- ⏸️ Profile and notification settings
- ⏸️ Migrate to MCP TypeScript SDK v2
- ⏸️ Clean up the 49 `no-explicit-any` lint warnings
