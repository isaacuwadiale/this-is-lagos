# This Is Lagos — playable web prototype

A first playable browser prototype for the This Is Lagos project.

## Run locally
Because this project uses JavaScript modules, run it from a local web server rather than opening `index.html` directly.

### Easiest option
- Install Visual Studio Code.
- Install the **Live Server** extension.
- Open this folder in VS Code.
- Right-click `index.html` and choose **Open with Live Server**.

Or use Python:
```bash
python -m http.server 8000
```
Then visit http://localhost:8000

## Publish with GitHub Pages
1. Create a GitHub repository, for example `this-is-lagos`.
2. Upload `index.html`, `style.css`, and `game.js` to the repository root.
3. Open **Settings → Pages**.
4. Under Build and deployment, choose **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then Save.
6. Wait for GitHub to publish the site. Your URL will be `https://YOUR-USERNAME.github.io/this-is-lagos/`.

## Current prototype features
- 3D Lagos-inspired street environment and buildings
- Basic third-person player movement
- Selectable third-person, first-person and isometric camera
- Simulated in-game clock and day/night lighting
- Clear/rain weather toggle and animated rain
- Responsive interface and basic touch movement controls
- Profile name editing (local session only)

## Important
This is an early client-side prototype. It does **not** yet include online multiplayer, accounts, persistent profiles, real Lagos geospatial data, professions, chat, payment processing, real-money wallets, or production infrastructure. Those require separate backend services, security work, moderation, and legal/payment compliance. A five-million-concurrent-user target requires a major distributed infrastructure project; it is not provided by GitHub Pages.

## Welcome screen and account entry (v3)
- The game now opens on the **THIS IS LAGOS GAME — REALITY AT ITS BEST** welcome screen.
- Three Lagos city photographs rotate one at a time every five seconds with a horizontal transition.
- Log in and Create Account open the existing Supabase authentication flow.
- A first-time player is asked to set a player name and character colours before entering the city. Their appearance and starting position are saved in `player_characters`.
- Returning players load their saved character and player data before the game is revealed.
- Signing out returns to the welcome screen. The game world stays covered while signed out, so the previous local character is not presented as an active player.

The welcome slideshow uses externally hosted Unsplash images and therefore requires an internet connection to display those photographs. Authentication and saved player data continue to use the configured Supabase project.


## Male and female character models
- Male players load `models/The_Miami_Dealer.glb` on desktop and `models/The_Miami_Dealer_mobile.glb` on mobile.
- Female players load `models/Athletic_woman.glb` on desktop and mobile. The female file is the optimised 11.48 MB GLB; mobile texture maps are reduced by the existing mobile texture budget and the model is within the existing 12 MiB download cap.
- The game loads only the selected gender model. When the saved gender changes, the previous model's geometry, materials, and textures are disposed before the replacement is loaded.
- Female animation clips included: `Idle-loop`, `Walk-loop`, `Run-loop`, `Strafe right-loop`, `Strafe left-loop`, `Jump`, and `Jump land`. The movement controller selects idle, walk, run, and side-strafe clips; jump clips are included but not yet triggered by a jump action.
- Gender is read from the saved character appearance in Supabase. First-time setup still allows the player to choose gender; subsequent account profile display is read-only.
- The Account button is labelled `Account / Profile`; player name and gender are displayed without edit controls after first-time setup.


## Grand Garage vehicle dealerships (v18 development)
- Added 20 physical Grand Garage showroom locations distributed across the full playable city.
- All 20 branches share one vehicle catalogue and stock pool. Each catalogue model is represented by one display car in each showroom, regardless of the number of units in stock.
- Dealership locations have distinct car icons on the city map at overview zoom and can be found through map search. The DEALERS control lists branches and starts road-network navigation to a selected branch.
- Visiting a showroom allows a signed-in player to browse available vehicles. Purchases use a Supabase RPC transaction that checks the player's cash balance, locks the vehicle stock row, deducts game cash, reduces stock and creates persistent ownership records.
- The first drivable car is a lightweight procedural 3D placeholder. WASD drives, E exits, and E near a parked owned car re-enters it. The player can drive out through the showroom front opening.
- Admin Control now signs in through Supabase and requires the account to be listed in `til_admin_users`. Admin sets each model's total stock; stock is shared across all 20 branches.

### Supabase setup required for online purchases
1. Open the Supabase SQL Editor for the project configured in `supabase-config.js`.
2. Run the complete `vehicle-dealership-setup.sql` file. It creates the shared catalogue, admin access list, ownership and purchase tables, RLS policies, and the secure purchase function.
3. Find the administrator account UUID in Supabase Authentication → Users. Add it with: `insert into public.til_admin_users(user_id) values ('YOUR-AUTH-USER-UUID');`
4. Open `admin-control.html`, sign in with that administrator account, and add vehicle listings and total stock.
5. Ensure each player has a row in `player_finances` with a `cash_balance_kobo` value. The purchase function uses this existing in-game cash field; it does not use real-money payments.
6. Players sign in, navigate to one of the 20 showrooms, and use the DEALERS control to browse and purchase.

The SQL migration assumes the existing `player_finances` table has `user_id` and `cash_balance_kobo`, as read by `account.js`. Run the migration before testing the Admin Control or player purchases. Do not remove the existing tables or replace the current Supabase configuration.

## Player account dashboard (v0.90 development)
- The Account / Profile window now uses a large, approximately 80%-viewport desktop layout and adapts to a single-column layout on smaller screens.
- The green Player ID header includes a copy control.
- Player information is grouped into large, colour-coded expandable cards: Game Status, Wallet Balance, My Vehicles, Inventory, Mailbox, Offers & Activities, and My Profile.
- The wallet card reads the existing `wallet_accounts` deposited and earned balance fields and is prepared to show recent rows from `wallet_transactions` when that table is installed.
- Mailbox and offer cards are prepared to read `til_player_messages` and `til_player_offers`. Those message/offer tables and the voucher wallet backend are not created by this UI update; install the forthcoming wallet/voucher database migration before expecting live messages, unread counts, transaction history or voucher redemption.
- Missing optional tables are handled by the existing account data loader without preventing the player from signing in or loading their saved character.


## Account dashboard visual update (v0.90)
- Account window uses a translucent, frosted-glass treatment designed to reveal the Lagos game world behind it.
- Account sections use compact, independently expandable colour-tinted cards (four columns on wide screens, three on medium screens, two on mobile).
- Player name and Player ID remain at the top, with the copy control.
- Wallet voucher redemption interface remains part of the wallet card.


## Admin Portal and voucher management
- The Admin Portal uses the existing authorised administrator list (`til_admin_users`) and keeps vehicle catalogue tools under Inventory Management.
- Voucher Management supports secure unique code batches, an amount in naira, no-expiry by default, optional expiry dates or validity periods, copy/export, unused-voucher deletion, and redeemed-voucher history.
- Voucher redemption credits the existing `wallet_accounts.deposited_available_kobo` balance through `redeem_wallet_voucher`. A voucher can be redeemed only once.
- The Dashboard shows total accounts with the live online count directly beneath it, plus vehicle and voucher totals.
- Player online status uses Supabase Realtime presence and is cleared by Realtime when a connection ends.

### Admin Portal database setup
1. Keep the existing `vehicle-dealership-setup.sql` migration installed.
2. Run `admin-portal-setup.sql` in the same Supabase project's SQL Editor.
3. Confirm your administrator account is already listed in `til_admin_users`.
4. Open `admin-control.html` and sign in.

The existing wallet schema must provide `wallet_accounts.user_id` and `wallet_accounts.deposited_available_kobo`, as expected by the player account screen. If the wallet table is not set up yet, install its wallet schema before testing voucher redemption.

### Voucher redeemer identity display (v26)
- Voucher Management now resolves each redeemed voucher to the player's display name, This Is Lagos Player ID, registered email, and underlying Supabase User ID.
- The voucher search now matches code, player name, Player ID, email, and User ID. CSV export includes all of these identity fields.
- The Admin Portal reads the joined voucher/player identity data through the admin-only `til_admin_voucher_records()` RPC. The RPC checks `til_admin_users` and does not expose player emails to ordinary game accounts.
- To enable this display, run `voucher-player-identification.sql` in the same Supabase project's SQL Editor. This migration creates only the admin-only read RPC; it does not modify voucher records, wallet balances, or the redemption function.


## Mail & Notifications (in-game messages)
Admins can send in-game messages from **Admin Portal → Mail & Notifications**.
- **Two kinds:** *Mail* (subject + message, shown in the player's MAIL box) and *Notification* (message only, shown in the ALERTS list).
- **Recipients:** one player, selected players (search by name / player ID / email and tick), an admin-made **group**, or **All players**.
- **Unread badge:** the MAIL and ALERTS buttons in the game show a red number of unread messages; it clears as the player reads them. New messages also pop up as a short banner and arrive live (Supabase Realtime, with a 30-second refresh as a safety net).
- **Admin tools:** Sent messages (with read counts and per-player read status), recall/delete a message for everyone, and Groups (create, edit, delete).
- **Setup:** run `mail-notifications-setup.sql` in the Supabase SQL Editor (after `admin-portal-setup.sql`). It only adds new tables and functions.
- **Files:** `messages.js` (player side, loaded from `index.html`), `admin-control.html` (admin side). `game.js` is not modified.
- Note: "All players" delivers to everyone registered at the time of sending; accounts created later do not receive older broadcasts.
- **Account / Profile mailbox:** the "Mailbox" card on the Account / Profile page now shows mail and notifications together (newest first, NEW tags, unread count). Tap a row or "Open full mailbox" for the reader, which has All, Mail and Notifications tabs. The MAIL and ALERTS buttons stay in the right-hand column. `account.js` has one added line that calls `window.tilMountMailbox`.

## Layout v2 (right-hand icons)
- The right column now has: PLAYER, camera, Activity Feed, MAIL, ALERTS and the 🔍 zoom control (it opens to the left). Transport, Dealers, Weather and My Vehicles icons were removed (dealers, transport and garage are still reachable from the Activity Feed; vehicles from Account / Profile).
- The old always-visible character panel (player name, Account / Profile, Map view) now opens from the PLAYER icon. Only one side panel is open at a time. See `ui-layout.js` and the end of `style.css`.

## Mobile pad fixes
- Walking forward/back was reversed on every device (W and the ▲ pad walked toward the camera). Fixed at the source in game.js: forward now walks away from the camera; first-person on foot now faces the same way as the other views. Driving is unchanged.
- Long-pressing the pad or side icons no longer highlights text or shows "Copy".

## Grand Garage door window
Walking up to the front door of any of the 20 Grand Garage dealerships (or into the showroom) opens a window by itself: dealership number, location (street), district, your balance, total cars for sale across all dealerships, and each model with price, specs and quantity left. Browse with ‹ ›; Purchase (tap twice to confirm) deducts the price from the player's balance through `til_purchase_vehicle`. Stock and prices come from the admin's Inventory Management (`til_vehicle_catalog`); all dealerships share one stock pool. No new SQL is needed (`vehicle-dealership-setup.sql` is already in use).

## Vehicle performance, start PIN and purchase mail
- **Admin sets the real performance** per model (Admin Portal > Inventory Management): top speed (20-300 km/h), acceleration (1-100), braking (1-100) and engine power (HP). These drive the car: top speed is the speedometer maximum, acceleration is the pull from standstill, braking is the stopping force, and more engine power keeps the car accelerating harder close to its top speed. The old "handling" field was removed.
- **Everything else stays the Mercedes-Benz GLE 53 AMG Coupe's for every car, now and in future:** steering lock, turning angle, wheel turn, cornering limit, reverse speed.
- **Start PIN:** every purchase gets a 5-digit PIN generated by the system (different cars may share a code). Getting into an owned car opens a keypad; the car does not move until the right PIN is entered (5 wrong tries = 30 s wait). Showroom demo cars (test drive) need no PIN.
- **Mail on purchase:** the buyer instantly gets an in-game mail: thanks for buying the car, thanks for the patronage from Grand Garage N, and the start PIN. The PIN also appears under My Vehicles in Account / Profile.
- **Bring my car to me:** each owned car in Account / Profile has a button that places it beside the player (the old My Vehicles icon was removed from the screen).
- **Setup:** run `vehicle-pin-performance-setup.sql` once in the Supabase SQL Editor (after the dealership and mail SQL files).

## Test drives, Car IDs, colours, resale and PIN change
- **Test drive (showroom demo cars):** 5-minute limit with an on-screen countdown (turns red in the last 30 s). At 0:00 the driver is put out of the car automatically and the car returns to its spot in the showroom. Cars you own have no time limit.
- **Unique Car ID:** every single car has its own ID (CAR-000001 ...). Adding a batch of 20 creates 20 different IDs. The ID shows in Inventory Management (View cars & IDs, with colour, status and owner), in My Vehicles, in the purchase mail and on the PIN keypad.
- **Batch colour:** the admin picks a colour for every batch; the car the buyer receives has that colour.
- **Sell / transfer:** My Vehicles > Sell / transfer a car: buyer's Player ID + Car ID + start PIN. The car is registered to the buyer, who receives a NEW start PIN by mail (no payment is handled by the game for player-to-player sales yet).
- **Change start PIN:** My Vehicles > Change start PIN: Car ID + current PIN + new 5-digit PIN. 5 wrong PINs lock sales/PIN changes for that car for 10 minutes.
- **Setup:** run `vehicle-units-resale-setup.sql` once (after the three earlier vehicle/mail SQL files).

## Selling a car with a price (invoice) + exact performance
- **Sale flow (Account / Profile > My Vehicles > Sell a car):** the owner enters the buyer's Player ID, the Car ID, the car's start PIN and the agreed amount, then sends the invoice. The invoice reaches the buyer as a mail and under *Vehicle invoices*, shown against his balance. He taps **OK** (only if his balance is enough) and then **confirms again**. Only then does the whole deal happen in one step: money moves buyer -> seller, the car is registered to the buyer with a new start PIN, and **both players get a confirmation mail**. Either side can back out first (buyer: Decline, seller: Cancel invoice); invoices expire after 48 hours; a car can have only one open invoice. The free transfer function was removed.
- **Exact performance:** `vehicle-performance.js` is the single model used by both the game and the Admin Portal. Whatever the admin sets for top speed, acceleration, braking and engine power is exactly how the car drives (the speedometer reaches and holds the top speed exactly). Inventory Management shows the real figures (0-100 km/h time, time to top speed, stopping distance from 100 km/h) live while the admin types.
- **Never changed by the admin, same for every present and future car:** steering lock (60 degrees), steering-wheel turn, steering response rate, turning angle / turn-rate scale, cornering limit at speed, reverse speed, wheelbase and track.
- **Setup:** run `vehicle-sales-setup.sql` once (after `vehicle-units-resale-setup.sql`). Upload `vehicle-performance.js` and `vehicle-trade.js` (new) with the changed files.

## Shared multiplayer world

Every signed-in player is in the same world and sees the others walk and drive in real time.

**One-time setup:** run `multiplayer-world-setup.sql` in the Supabase SQL editor (safe to run again). Without it, players still see each other, but cars cannot be lent and driven by others.

* **Live sync** (`multiplayer.js`): Supabase Realtime broadcast, up to 20 updates/s per moving player (10-15/s in crowds), nearby players only (1200-unit squares). Others are drawn ~110 ms in the past and interpolated, so they glide.
* **Lending a car:** a car always stays its owner's. Another player walks up, presses E, and must type the owner's 5-digit PIN. The PIN is verified on the server (`til_vehicle_claim`), never sent to other browsers; 5 wrong tries lock that player out of that car for 30 s. One driver at a time; the lease expires 15 s after a crash.
* **Saving:** live movement uses Realtime, not the database. The driver saves the car 2x/s while moving (one request at a time, newest wins) and again on exit; the character saves every 2 s while moving, and when the tab is hidden or closed.
* **Collisions** (`collision.js`): walkers are circles, cars are oriented boxes the size of the full body, and buildings, walls, trees, street-light and bus-sign poles, shelters and pitches are boxes. Walker vs walker, walker vs car, car vs car, car vs walker and car vs building are all exact shape tests, so no part of one object enters another. A car stops dead on a head-on hit.
* Each browser enforces its own collisions (there is no game server), so very high latency can cause a brief overlap and a determined cheater could bend the rules.

## LagTaxi phone and fleet (initial implementation)
- `lagtaxi.js` adds the in-game wide-screen phone with Message and LagTaxi apps.
- Message delivery uses `til_phone_messages` and the `til_phone_send_message()` RPC. Players address messages by their public This Is Lagos Player ID; inbox reads are restricted to sender and recipient.
- LagTaxi destination lookup calls the same map-search index and whole-city road graph used by the game. The phone previews the road route and charges the existing wallet a flat ₦50 through `til_lagtaxi_book()`.
- The initial live taxi simulator defines 35 invisible home zones with four taxi identities per zone. One connected client is elected to simulate the fleet and broadcasts taxi positions to other clients. Taxis patrol at 40 km/h, travel to pickup at 80 km/h, carry passengers at 80 km/h and return to their home zone at 80 km/h. The fleet is instantiated using the game's existing Mercedes GLE visual factory, recoloured white and branded LagTaxi in yellow on both sides.
- Run `lagtaxi-setup.sql` in the Supabase SQL Editor before testing messages or paid bookings. This migration expects the existing `profiles(user_id, player_id)` and `wallet_accounts(user_id, deposited_available_kobo, earned_available_kobo)` structures.
- This is an initial implementation: fleet simulation currently elects a live browser session as its temporary world simulator. The taxi AI still needs full road-traffic interaction testing, traffic-light phase integration, obstacle-aware overtaking, exact bus-lane pickup positioning, and long-duration multiplayer failover/persistence validation before it should be treated as production-ready.
