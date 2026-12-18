# Macrolog for the web

This directory contains the browser release. The Pages workflow builds only this
directory. The rest of the repository is the separate desktop project.

Build the browser release without deploying:

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:pages
npm run preview -- --host 127.0.0.1
```

Open the printed URL ending in /macrolog/. On iPhone, use Safari's **Share →
Add to Home Screen**. Load it online once to cache the app and public food table.
Diary data stays in the browser's IndexedDB. Clearing the site's data deletes it.
Online barcode lookups still need a connection.

Food database sources and attribution: [data/LICENSE-foods.md](data/LICENSE-foods.md).

Interface icons: Phosphor Icons 2.1.1 (MIT). See [license](ui/public/phosphor-icons-LICENSE.txt).
