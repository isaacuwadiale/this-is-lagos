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
