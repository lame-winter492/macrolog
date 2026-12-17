# Macrolog

A calorie, macro and food tracker that runs on your own computer, either as a desktop app or in your browser. Both versions use the same data.

- **Log** what you eat each day, by meal (breakfast, lunch, dinner, snacks). A week strip shows each day's progress as a ring. The calorie tile and the protein, carbs and fat tiles show progress against your daily goals.
- **Foods**: your own food list. Values are per 100 g or per serving. If you add a serving size in grams, you can log either way.
- **Scan** a barcode or QR code with your camera or from a photo, or type the code. Codes you've saved find your own food straight away. A product barcode you haven't saved is looked up in [Open Food Facts](https://world.openfoodfacts.org) and fills in the form for you to check and save. Any QR code or text can be stuck on your own foods (a meal-prep box, say) and scanned later.
- **History**: calories per day as a chart, days logged, and averages for the last 7, 30 or 90 days. Click a day to open it.
- **Goals**: daily calorie and macro targets, with how your macro goals split your calories.

The interface follows your system's dark or light setting and switches to a bottom tab bar in narrow windows.

Everything stays on this computer, in a SQLite file. The only network use is the Open Food Facts lookup when you scan an unknown product barcode.

## Requirements

- [Rust](https://rustup.rs) (stable, MSVC toolchain on Windows)
- [Node.js](https://nodejs.org) 20 or newer
- Windows 10/11 already includes the WebView2 runtime the desktop app uses.

Install the JavaScript dependencies once:

```powershell
npm install
```

## Run in the browser

```powershell
npm run web
```

This builds the UI and starts the local server, then prints the address: http://localhost:7878. Stop it with Ctrl+C. Server options, passed after `--`:

```powershell
npm run server -- --port 8080 --db D:\food\data.db
```

The server listens on this computer only (127.0.0.1), because the API has no login.

## Run the desktop app

```powershell
npm run desktop
```

This opens the app window with live reload, for development. To build a standalone app and installer:

```powershell
npm run desktop:build
```

The app ends up at `target\release\macrolog-desktop.exe`, with installers under `target\release\bundle\`.

## Online version (GitHub Pages)

**https://lame-winter492.github.io/macrolog/** runs the same app with no server: foods, meals
and goals are kept in your browser (IndexedDB), and barcode lookups go straight to Open Food
Facts. It is separate from the desktop app's data, and clearing the site's data deletes it.

`npm run build:pages` makes that build (`vite build --mode pages`, served under `/macrolog/`),
and `.github/workflows/pages.yml` publishes it on every push to `main`.

## Liquid Glass

The brand, the tab bar and the floating day summary are real Liquid Glass from
[liquid-rust](https://github.com/al1h3n/liquid-rust), compiled to WebAssembly and drawn with
WebGPU. The page is laid out inside a `<canvas content="drawable">`; on every rendering
update it is drawn into liquid-rust's content texture with the HTML-in-Canvas API
(`GPUQueue.drawElementImageToTexture`), and the glass refracts it. Clicks, scrolling and
text fields keep working through the canvas.

- Works in the desktop app (WebView2) and in Chromium 159 or newer. Other browsers get the
  normal page with solid surfaces.
- Turn it off under Goals → Liquid Glass.
- The built module is checked in (`ui/src/glass/pkg`). To rebuild it after changing
  `crates/glass`, install the target and the matching bindgen once, then run `npm run glass`:

  ```
  rustup target add wasm32-unknown-unknown
  cargo install wasm-bindgen-cli --version 0.2.130
  npm run glass
  ```

## Icons

The icons are Apple's SF Symbols (Bold), taken from [Znak](https://github.com/ruan-luidy/Znak).
`ui/src/components/sf.ts` holds only the path data of the symbols the app uses, and `<Sf name="…">`
draws one in a square frame so every symbol has the same optical size.

SF Symbols belong to Apple, which licenses them only for apps on Apple platforms. Using them
here, and in the GitHub Pages build, is outside that license.

To add a symbol, export its path with Znak (`Symbols.TryParse(name, out var s)`, then
`s.Size()` and `s.PathData()` from the `Znak.Wpf` library) and add it to `sf.ts`.

## Your data

Both versions read and write the same database file:

- Windows: `%LOCALAPPDATA%\Macrolog\data.db`
- macOS: `~/Library/Application Support/Macrolog/data.db`
- Linux: `~/.local/share/Macrolog/data.db`

The Goals page shows the exact path. To back up, copy that file while the app is closed. Deleting a food hides it from your list, but days you already logged keep their numbers.

## Scanning notes

- The camera needs permission the first time. With no camera, use **From a photo…** or type the code.
- In the browser, the camera only works on `http://localhost`. Browsers block cameras on plain-HTTP addresses from other devices, so phone scanning over your network isn't supported yet.
- Open Food Facts data comes from volunteers. Check the numbers against the label before you save.

## Project layout

```
crates/core     Rust: data model, SQLite storage, Open Food Facts lookup, the API both front ends use
crates/server   Rust: local web server (axum), serves the UI and POST /api/rpc
src-tauri       Rust: desktop app (Tauri 2), the same API as a Tauri command
ui              TypeScript + Preact UI, built with Vite into dist/
```

The UI sends every request as `{ "op": ..., "args": ... }`. In the desktop app it goes through a Tauri command; in the browser it goes to `POST /api/rpc`. Both pass it to `macrolog_core::rpc::handle`, so all logic is in one place.

Development:

```powershell
cargo test
```

```powershell
npm run dev
```

`cargo test` runs the core tests. `npm run dev` starts a Vite dev server on http://localhost:5173 with hot reload. It sends `/api` calls to the Rust server, so run `npm run server` alongside it.

## Apple Health (planned)

Apple Health data lives only on iPhone, iPad and Apple Watch. A Windows app or a browser page can't read or write it, so the integration needs a small iOS piece. Likely options, roughly in order of effort:

1. **iOS app build.** Tauri 2 can also build for iOS. With a HealthKit plugin, the same UI and Rust core would run on the phone. Each logged entry would be written as Dietary Energy, Protein, Carbohydrates and Total Fat samples, and Active Energy would be read back to show calories burned next to calories eaten.
2. **Shortcuts.** An iOS Shortcut could send food entries to Health, or Health data to the app, through the API. This needs the server reachable from the phone over HTTPS.
3. **Health export import.** Import the `export.zip` from the Health app for one-off history (weight, activity).

Groundwork already in place: every log entry has a stable random `uid` and an `updated_at` time. A sync can pass these to HealthKit as its sync identifier and version, so edited entries update their Health samples instead of being duplicated. The Calories tile has room for a "burned" figure once that data exists.

## Renaming the app

The name shown in the app, its window title and the data folder all come from `APP_NAME` in `crates/core/src/lib.rs`. Change it there and in this README's title. The bundle identifier in `src-tauri/tauri.conf.json` and the crate and package names are internal and can stay as they are. Changing `APP_NAME` also changes the data folder, so move `data.db` across if you've already logged food.
