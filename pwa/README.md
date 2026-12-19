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

### Packaged product coverage

Brand search includes a small bundled set of exact-GTIN package labels, initially four
Barilla pesto variants. Look for **Packaged foods** when searching or scan the
barcode. The saved diary takes precedence; package lookup works offline and asks
you to check your own label before saving. Sources are linked in the food form and
in `crates/domain/src/service/catalog.rs`. Add rows only after verifying the exact
GTIN and matching per-100-g label; never assume one variant's values for another.

**Search online** uses [Open Food Facts](https://world.openfoodfacts.org/)
([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)) when enabled. It searches
the provider's index for more brands, with German listings first in German. Its
coverage is not exhaustive and labels can change. Typed searches are sent only
when you tap the online action; a scan looks online only if the product is not
bundled or already saved and you enabled online lookup. No diary records or camera
images are sent. If no result matches, you can still enter the label manually.
