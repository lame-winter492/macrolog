# Macrolog

A calorie, macro and food tracker that runs on your own computer, either as a desktop app or in your browser. Both versions use the same data.

- **Log** what you eat each day, by meal (breakfast, lunch, dinner, snacks), and see calories, protein, carbs and fat against your daily goals.
- **Foods**: your own food list. Values are per 100 g or per serving. If you add a serving size in grams, you can log either way.
- **Scan** a barcode or QR code with your camera or from a photo, or type the code. Codes you've saved find your own food straight away. A product barcode you haven't saved is looked up in [Open Food Facts](https://world.openfoodfacts.org) and fills in the form for you to check and save. Any QR code or text can be stuck on your own foods (a meal-prep box, say) and scanned later.
- **History**: calories per day as a chart, plus averages for the last 7, 30 or 90 days. Click a day to open it.
- **Goals**: daily calorie and macro targets.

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

## Renaming the app

The name shown in the app, its window title and the data folder all come from `APP_NAME` in `crates/core/src/lib.rs`. Change it there and in this README's title. The bundle identifier in `src-tauri/tauri.conf.json` and the crate and package names are internal and can stay as they are. Changing `APP_NAME` also changes the data folder, so move `data.db` across if you've already logged food.
