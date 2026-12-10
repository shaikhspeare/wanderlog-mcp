# Wanderlog API reference

Wanderlog has no public API. Everything here is the private web-client API, reverse-engineered. It can change without notice.

- Auth: `Cookie: connect.sid=s%3A...` on every request, REST and WebSocket.
- REST base: `https://wanderlog.com`. Responses are `{success, ...payload}`.
- Trip edits: ShareDB over `wss://wanderlog.com/api/tripPlans/wsOverall/{tripKey}` with json0 ops (`a:"s"` subscribe, `a:"op"` submit). Error 4001 "Too many requests" means rate limited; the op was not applied.
- Rate limits: REST answers 429 with `Retry-After`. Other projects suggest about 1.5 s between writes.

## Endpoints this server calls (verified by the integration tests)

| Purpose | Method and path |
|---|---|
| Current user (auth probe) | `GET /api/user` |
| Trips home | `GET /api/tripPlans/home` (`ownTripPlans`, `friendsPrivateSharedTripPlans`, `friendsTripPlans`) |
| Trip with resources | `GET /api/tripPlans/{key}?clientSchemaVersion=2&registerView=true` |
| Create trip | `POST /api/tripPlans` |
| Delete trip (to trash) | `DELETE /api/tripPlans/{key}` → `{success:true}`. Afterwards `GET` answers HTTP 200 `{success:false, errTypes:["tripPlanNotFound"]}`. |
| Restore trip | `POST /api/tripPlans/{key}/restore` body `{}` → `{success:true}` (the `/restore {keys}` variant was not needed). |
| Copy trip | `POST /api/tripPlans/copy/{key}` body `{}` → `data:{key, viewKey, id, title:"Copy of …", createdSectionIds}`. Itinerary content is copied. |
| Share link (view) | `POST /api/tripPlans/{key}/shareKey` body `{permissions:{showNotes, showReservations}}` → `data:"<viewKey>"`. One key per flag combination; `{showNotes:true, showReservations:false}` is the trip's default `viewKey`. `{canEdit, canView}` (DV) is rejected with `badShareKeyPermissions`. Anyone with `/view/<key>` can read the trip even when it is private. |
| Pending invites | `GET /api/tripPlans/{key}/invites` → `data:[]` |
| Expenses CSV | `GET /api/tripPlans/{key}/expensesAsCSV` → `text/csv`: `ID,Date,Expense,Amount,Currency,Category,Paid by,<one column per member>` |
| Travel times | `GET /api/directions/allDistanceInfoForPlace/v2?data={"fromPlace":{"id":"<google place_id>"},"toPlace":{"id":"…"}}` → `data:{driving, transit, walking}`, each `{fromPlaceId, toPlaceId, travelMode, route:{distance:{value,text}, duration:{value,text}, polyline}}` or missing. `{placeId}` keys are rejected. The trip fetch's `resources.distancesBetweenPlaces` caches the same shape keyed by `JSON.stringify([from, to, mode])`. |
| Flight schedule | `GET /api/flights/flightStops?airlineIata=VN&flightNumber=601&departDate=YYYY-MM-DD` → `data:[{depart:{type,date,time,airport:{iata,name,cityName,googlePlace}}, arrive:{…}}]`, one entry per leg. `GET /api/flights/allAirlines` → `data:[{iata, icao, name, localizedName}]`. |
| Exchange rates | Trip fetch `resources.currencyRatesUSD`: units of each currency per 1 USD. |
| Place autocomplete | `GET /api/placesAPI/autocomplete/v2?request={json}` |
| Place details | `GET /api/placesAPI/getPlaceDetails/v2?placeId=&language=` |
| Place photos | `POST /api/placePhotos/{placeId}` |
| Geo autocomplete | `GET /api/geo/autocomplete/{query}` |
| Geo | `GET /api/geo/{id}/clientGeo` |
| Guides | `GET /api/geo/geosWithGoodGuides`, `GET /api/tripPlans/browse/guides/{geoId}` |
| Lodging search | `POST /api/lodging/searchLodgings` |
| Session preference (currency) | `POST /api/sessionStore` |

## Trip fields written over ShareDB (verified 2026-12-10)

- `{"p":["title"],"od":old,"oi":new}` renames the trip.
- `{"p":["privacy"],"od":old,"oi":v}` with `v` in `private`, `friends`, `public`. Any other value is rejected ("Unknown internal error").
- `{"p":["itinerary","budget","amount"],"od":old,"oi":{"amount":n,"currencyCode":"THB"}}` sets the budget limit.
- A flight block created by the web app: `{id, type:"flight", flightInfo:{airline:{iata,name}, number:<int>}, depart:{type:"depart",date,time,airport:{iata,name,cityName,googlePlace}}, arrive:{…}, addedBy, text, travelerNames:[], confirmationNumber:"", attachments:[]}`, in a section `{id, heading:"Flights", text, placeMarkerColor:"#3498db", placeMarkerIcon:"plane", type:"flights", mode:"placeList", blocks}` placed after `textOnly`/`attachments` and before hotels.
- Expenses made in the web app put the payer in `splitWith.users` too: `{type:"individuals", users:[{type:"registered", id}]}`.
- Many REST errors come back as HTTP 200 with `{success:false, messages, errTypes}`; check `success`.

## Candidate endpoints for missing features (NOT verified here)

Collected on 2026-12-10 from other open-source clients. DV = denysvitali/wanderlog-cli, CB = cebrusfs/wanderlog-mcp-rs, MM = minormending/wanderlog-cli, AK = alankyshum/wanderlog-cli, ZY = ZawYePhyo/wanderlog_mcp. Verify each against a test trip before building on it, then move it to the table above.

Another write path some clients use: `POST /api/tripPlans/{key}/applyOps` with `{"ops":[...]}`. It skips the ShareDB version check, so this server keeps using ShareDB.

| Action | Implemented by | Endpoint / op | Source |
|---|---|---|---|
| Delete trip (to trash) | DV `delete_trip`/`delete_trips`; MM `trip delete`; AK `trips delete`; CB (test helper only) | `DELETE /api/tripPlans/{key}` → `{success:true}`. AK: a trashed trip "already reads as `tripPlanNotFound`". | [CB protocol](https://raw.githubusercontent.com/cebrusfs/wanderlog-mcp-rs/HEAD/docs/protocol.md), [DV contracts](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/artifacts/api-contracts/go_request_contracts.json) |
| Restore trip | DV `restore_trip` | **Conflict:** DV/MM use `POST /api/tripPlans/{key}/restore`. CB read `POST /api/tripPlans/restore` body `{keys:[key]}` from the web bundle and never called it. | [DV write_ops_social.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/write_ops_social.go), [CB protocol](https://raw.githubusercontent.com/cebrusfs/wanderlog-mcp-rs/HEAD/docs/protocol.md) |
| Permanent delete | CB (live-tested once) | `POST /api/tripPlans/deleteFromTrash` body `{keys:[key]}`. Contradicts AK's claim that "Permanent deletion is only in the web UI". | [CB protocol](https://raw.githubusercontent.com/cebrusfs/wanderlog-mcp-rs/HEAD/docs/protocol.md), [AK](https://raw.githubusercontent.com/alankyshum/wanderlog-cli/HEAD/README.md) |
| Copy trip | DV `copy_trip` | `POST /api/tripPlans/copy/{sourceKey}` | DV contracts |
| Rename trip | CB `rename_trip` op; DV `update_trip`; AK `trips rename` | Web client: `{"p":["title"],"t":"text0","o":[{"p":0,"d":"old"},{"p":0,"i":"new"}]}`. DV uses `{"p":["title"],"od":old,"oi":new}`. | [CB protocol](https://raw.githubusercontent.com/cebrusfs/wanderlog-mcp-rs/HEAD/docs/protocol.md), [DV write_ops_trip.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/write_ops_trip.go) |
| Privacy | DV `update_trip --privacy` | json0 `{"p":["privacy"],"od":old,"oi":new}`. Values: create default is `"friends"` (CB). The web FAQ says Public / Friends / Private. DV's CLI help says "public, private, unlisted" (possibly inaccurate). | DV write_ops_trip.go; [DV trips_metadata.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/cmd/trips_metadata.go); [FAQ](https://wanderlog.com/blog/faq) |
| Share link / key | DV `get_or_create_share_key` | `POST /api/tripPlans/{editKey}/shareKey` body `{permissions:{canEdit,canView}}` | DV write_ops_social.go |
| Invite collaborators | DV `send_trip_invites`, `list_trip_invites` | `POST /api/tripPlans/{key}/invite` `{invitees:[emails], message}`; `GET /api/tripPlans/{key}/invites` | DV contracts; [MM API.md](https://raw.githubusercontent.com/minormending/wanderlog-cli/HEAD/docs/API.md) |
| Add / remove collaborator | DV | `POST` / `DELETE /api/tripPlans/{key}/collaborator` `{userId}`. User lookup: `GET /api/user/byEmail?email=`. | DV write_ops_social.go |
| Flights add/edit/delete | DV `add/update/delete_flight`; AK `sync` (flights section) | `li` into the `type:"flights"` section, which is created at the right index when missing: `{id, heading:"Flights", type:"flights", mode:"placeList", placeMarkerColor:"#3498db", placeMarkerIcon:"plane", text, blocks}`. Block: `{type:"flight", confirmationNumber, startTime, endTime, depart:{type:"depart",date,time,airport{iata,name,cityName,googlePlace}}, arrive:{…}, flightInfo:{airline:{iata,…},number:<int>}, text, travelerNames:[], addedBy, attachments:[], upvotedBy:[]}`. Lookups: `GET /api/flights/flightStops?airlineIata=&flightNumber=&departDate=`, `GET /api/flights/allAirlines`. Section order: textOnly, attachments, flights, hotels, rentalCars, transit, cruise, normal. | [DV travel_write_ops.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/travel_write_ops.go), [AK](https://raw.githubusercontent.com/alankyshum/wanderlog-cli/HEAD/README.md) |
| Edit/remove hotel (lodging) | DV `update_lodging`/`delete_lodging`; AK `lodging` edits | Replace or `ld` the `type:"place"` block with `hotel:{checkIn,checkOut,confirmationNumber,travelerNames}` in the `type:"hotels"` section ("Hotels and lodging", `bed`) | DV travel_write_ops.go; AK README |
| Edit/remove transit | DV `add_train`, `delete_itinerary_block`; AK `sync` | `train` blocks in the `type:"transit"` section (`#17b978`, `subway`). Rental cars: `type:"rentalCars"` section (`#38a4a6`, `car`) holding `rentalCar` blocks. DV has no update-train. | DV; AK README |
| Restaurant reservations | none found | No project models a restaurant-reservation block. Food is a budget category only. | — |
| Attachments | none writes them | Blocks carry `attachments:[]`. An `attachments` section type exists in DV's ordering list. No upload endpoint documented. | DV travel_write_ops.go; [CB protocol](https://raw.githubusercontent.com/cebrusfs/wanderlog-mcp-rs/HEAD/docs/protocol.md) |
| Budget limit | DV `set_trip_budget` | json0 replace at `["itinerary","budget","amount"]` with `{amount, currencyCode}` (od/oi) | [DV budget_ops.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/budget_ops.go) |
| Expense split / paid-by | DV `add/update_trip_expense` (`SplitWithUserIDs`); AK `budget add --paid-by --split-with` | Expense fields `paidByUserId`, `paidByUser:{type:"registered",id}`, `splitWith:{type:"individuals",users:[{type:"registered",id}]}`. AK: split is divided equally; payer and split users must be trip contributors; `associatedDate` is the day the expense applies to, `date` is the creation day. Categories: flights, lodging, carRental, publicTransit, food, drinks, sightseeing, activities, shopping, gas, groceries, other. | DV budget_ops.go; AK README |
| Expenses CSV / budget summary | DV `get_trip_expenses_csv`; ZY `get_budget_summary` (computed client-side) | `GET /api/tripPlans/{key}/expensesAsCSV` | MM API.md; [ZY README](https://raw.githubusercontent.com/ZawYePhyo/wanderlog_mcp/HEAD/README.md) |
| Route optimization | DV `optimize-route` (CLI only, raw body); JongcherlPark scheduling scripts; MM `schedule-day` (chronological, not geographic) | `POST /api/directions/optimizeRoute` `{mode:"driving", places:[…]}` | DV README/contracts |
| Travel times / distances | DV; AK `places travel`, `trips travel` | `GET /api/directions/allDistanceInfoForPlace/v2?data={"placeId":…}`; `POST /api/directions/distancesForMode` `{mode, places}`. The trip fetch also returns `resources.distancesBetweenPlaces` (keys fromPlaceId, toPlaceId, mode). Per-block `travelMode` is null, driving, walking or transit. | DV contracts; AK README |
| Place cost | AK only (writes a `**Cost**` line into the note); DV `trips analytics` sums costs | No native per-place cost field documented. Cost goes through an expense with `blockId` set. | AK README; DV budget_ops.go |
| Add / remove day | CB `set_dates`; AK `--align-day-sections` | Extend: `endDate`+`days` od/oi plus `li` of a day section. Delete: `ld` of the section. Shifting changes every day's `date` (reservation, expense and journal dates are not shifted). Web "create the sections for me" appends `{id, heading:"", mode:"dayPlan", type:"normal", blocks:[]}`. | CB protocol; AK README |
| Export | DV `export_trip` | `POST /api/tripPlans/{key}/export/v2` ("export to Google Maps"). AK publishes an iCal feed via its own Worker. 738NGX and listo export from share links. | DV write_ops_social.go |
| Other trip actions | DV | autofill a day: `POST /api/tripPlans/autofillDay` `{tripPlanKey,tripPlanId,sectionId,sectionDate,geoId,query}`; change destination: `POST /api/tripPlans/{key}/updateTripPlanGeo/{geoId}`; like: `POST /api/tripPlans/{key}/like` `{liked}`; publish as guide: `POST /api/tripPlans/{key}/createGuideFromTripPlan`; AI suggestions: `POST /api/recommendations/v2`; trip from flights: `POST /api/tripPlans/flights` | DV journal_ops.go, write_ops_social.go |


## Account and settings (NOT verified here)

| Action | Implemented by | Endpoint | Source |
|---|---|---|---|
| Get me | DV `get_me`, CB, MM | `GET /api/user` (`{user:null}` when logged out) | CB protocol; DV contracts |
| Update profile (name, username, bio, location) | DV `update_me` | `POST /api/user` with body `{name?, username?, bio?, location?}` | [DV user_ops.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/user_ops.go) |
| Profile picture | none (endpoint only) | `/api/user/profilePicture` appears in the captured bundle | [DV api_calls.json](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/artifacts/api-contracts/api_calls.json) |
| Username taken | DV | `is_username_taken` (path not captured) | DV README |
| Notification inbox / mark read | DV | `GET /api/user/notifications?offset=`; `POST /api/user/notifications/markRead` `{notificationIds}` | DV contracts |
| Notification settings | DV `get/update_notification_settings` | `GET` / `POST /api/user/notification/settings` `{notificationSettings:{…}}` | DV contracts |
| Per-user key-value prefs | DV `get/set_user_kv` | path not captured in contracts (`kv-get userPrefs`) | DV README |
| Session store / preferences | DV | `GET /api/sessionStore`; set value; session preferences with `--locale` | [DV config_ops.go](https://raw.githubusercontent.com/denysvitali/wanderlog-cli/HEAD/pkg/wanderlog/config_ops.go) |
| UTC offset | DV `set_utc_offset` | `POST /api/user/utcOffset` `{utcOffset:<min>}` | DV contracts |
| Linked emails (Gmail import) | DV `get_user_emails` (read only) | `/api/user/emails`; `POST /api/emails/rate`. Disconnect is web-only per the FAQ: "wanderlog.com/settings → Linked mailboxes → Disconnect". | DV api_calls.json; [FAQ](https://wanderlog.com/blog/faq) |
| Block user / following | DV | `POST /api/user/block` `{userId}`; `/api/user/following/list` | DV contracts |
| Logout | DV `server_logout` | `POST /api/user/logout` | DV user_ops.go |
| Flight deal settings | none | `/api/user/saveFlightDealSettings` (bundle only) | DV api_calls.json |
| Account deletion | none | Web: profile → Settings → "Delete account". `/api/user/isDeleting` appears in the bundle. | FAQ; DV api_calls.json |
| Home currency | none found | Not in the FAQ or any project. Expenses carry `currencyCode` per item and the budget has `amount.currencyCode`. | — |
| Units (miles/km) | not a setting | FAQ: distances follow the device locale (English (US) gives miles, English (Canada) gives km). "no separate unit setting yet". | [FAQ](https://wanderlog.com/blog/faq) |
| Payments / Pro subscription | none | `/api/payments/*` (Stripe subscription, trial) in the bundle | DV api_calls.json |

