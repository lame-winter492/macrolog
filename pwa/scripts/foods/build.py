"""Builds data/foods.bin, the food table that comes with Macrolog (docs/redesign/PLAN.md, 4.17).

Usage: python -I scripts/foods/build.py FOLDER

FOLDER holds the official files, unchanged, as downloaded:
- BLS_4_0_2025_DE.zip                                from https://www.blsdb.de/download
- FoodData_Central_sr_legacy_food_csv_2018-04.zip    from https://fdc.nal.usda.gov/download-datasets
- FoodData_Central_survey_food_csv_2024-10-31.zip    from the same page

Only needed when a source has a new version, or one of the lists next to this file changed.
The same input gives the same bytes. Needs nothing but Python 3.

Format: gzip of UTF-8 text. First line: format, version of BLS, version of USDA, number of foods
from each. Then one line per column, cells separated by tabs: code, German name, English name,
words of our own, place among the everyday foods, portions (English|German|grams;…), density
(d: drink, s: something taken by the spoon), and the nutrients in the order below. An empty cell
is unknown. Reading it: crates/domain/src/table.rs.
"""

import collections
import csv
import gzip
import hashlib
import io
import pathlib
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE.parent.parent / "data" / "foods.bin"

BLS = "BLS_4_0_2025_DE"
LEGACY = "FoodData_Central_sr_legacy_food_csv_2018-04"
SURVEY = "FoodData_Central_survey_food_csv_2024-10-31"
SHA256 = {
    BLS: "12b7a6ba62807ec9b301eb276f897dc85f99b2292311618dec3749a12d984c91",
    LEGACY: "b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0",
    SURVEY: "5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c",
}
HEADER = ["macrolog-foods 1", "4.0 (2025)", "SR Legacy 2018-04, FNDDS 2021-2023"]

# The BLS component and the USDA nutrient number for each column. "-": USDA has nothing like it.
NUTRIENTS = """
ENERCC 208  ENERCJ 268  PROT625 203  CHO 205  SUGAR 269  FAT 204  FASAT 606  FIBT 291  POLYL -
ALC 221  OA -  NA 307  VITAA 320  VITC 401  VITD 328  VITE 323  VITB12 418  NIAEQ -  FOL 435
CA 301  FE 303  MG 304  K 306  ZN 309  ID -
""".split()
BLS_KEYS, USDA_KEYS = NUTRIENTS[::2], NUTRIENTS[1::2]
# Measured, and too little to count.
TRACE = {"TR", "<LOD", "<LOQ", "<LOD or <LOQ"}
# Below every everyday food, above the rest of the table.
USDA_PLACE = "500"


def stop(text):
    sys.exit(f"Stopped: {text}")


def number(x):
    """Six digits: Excel wrote 9.3 as 9.3000000000000007."""
    return "%.6g" % float(x)


def words(x):
    return re.sub(r"\s+", " ", x).strip()


def read_list(name, columns):
    for n, line in enumerate((HERE / name).read_text("utf-8").splitlines(), 1):
        if line.strip() and not line.startswith("#"):
            cells = [c.strip() for c in line.split("\t")]
            if len(cells) > columns:
                stop(f"{name}, line {n} has too many columns")
            yield cells + [""] * (columns - len(cells))


# ---- BLS, one sheet of an Excel file ----

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def column(ref):
    n = 0
    for c in ref:
        if not c.isalpha():
            break
        n = n * 26 + ord(c) - 64
    return n - 1


def sheet(outer):
    inner = io.BytesIO(outer.read(f"{BLS}/BLS_4_0_Daten_2025_DE.xlsx"))
    with zipfile.ZipFile(inner) as z:
        text = lambda el: "".join(t.text or "" for t in el.iter(MAIN + "t"))
        shared = []
        for _, el in ET.iterparse(z.open("xl/sharedStrings.xml")):
            if el.tag == MAIN + "si":
                shared.append(text(el))
                el.clear()
        first = [n for n in z.namelist() if n.startswith("xl/worksheets/sheet")][0]
        for _, el in ET.iterparse(z.open(first)):
            if el.tag != MAIN + "row":
                continue
            row = {}
            for c in el.findall(MAIN + "c"):
                v, kind = c.find(MAIN + "v"), c.get("t")
                if kind == "inlineStr":
                    row[column(c.get("r"))] = text(c)
                elif v is not None:
                    row[column(c.get("r"))] = shared[int(v.text)] if kind == "s" else v.text
            yield row
            el.clear()


class BlsFood:
    def __init__(self, row, at):
        self.code, self.de, self.en = (words(row[i]) for i in range(3))
        self.values = {}
        for k in BLS_KEYS:
            v = row.get(at[k], "-").strip()
            if v in ("", "-"):
                self.values[k] = ""
            elif v in TRACE:
                self.values[k] = "0"
            else:
                try:
                    self.values[k] = number(v)
                except ValueError:
                    stop(f"{self.code} has {v!r} for {k}")

    def about_the_same(self, other):
        for k in ("ENERCC", "PROT625", "FAT", "CHO", "FIBT"):
            a, b = (float(f.values[k] or 0) for f in (self, other))
            if abs(a - b) > max(0.02 * b, 0.5):
                return False
        return True


def read_bls(outer):
    rows = sheet(outer)
    head = next(rows)
    at = {}
    for i, name in head.items():
        at.setdefault(name.split()[0], i)
    missing = [k for k in BLS_KEYS if k not in at]
    if missing or not (head[1], head[2]) == ("Lebensmittelbezeichnung", "Food name"):
        stop(f"the BLS sheet has other columns than expected {missing}")
    foods = [BlsFood(r, at) for r in rows if r.get(0)]

    by_name = {f.de: f for f in foods}
    frozen = re.compile(r",? tiefgefroren(, )?")

    def has_fresh_twin(f):
        """The same food, not frozen, with the same values."""
        if "tiefgefroren" not in f.de:
            return False
        for name in (
            re.sub(r",? tiefgefroren, ", " ", f.de),
            re.sub(r",? tiefgefroren, ", ", ", f.de),
            re.sub(r",? tiefgefroren", " roh", f.de),
            re.sub(r",? tiefgefroren", ", roh", f.de),
            re.sub(r",? tiefgefroren", "", f.de),
        ):
            twin = by_name.get(name.strip())
            if twin and twin is not f and f.about_the_same(twin):
                return True
        return False

    special = re.compile(r"Beikost|für Gebäck|\(S [IVX]+\)|\(E \d{3}")
    return foods, [f for f in foods if not special.search(f.de) and not has_fresh_twin(f)]


# ---- USDA, CSV files ----


class Usda:
    def __init__(self, archives, wanted):
        self.names = {}
        self.values = collections.defaultdict(dict)
        self.portions = collections.defaultdict(list)
        for source, z in archives.items():
            legacy = source == LEGACY

            def table(name):
                return csv.DictReader(io.TextIOWrapper(z.open(f"{source}/{name}.csv"), "utf-8"))

            # SR Legacy points to nutrients by id, FNDDS by number.
            numbers = {r["id"]: r["nutrient_nbr"].split(".")[0] for r in table("nutrient")}
            for r in table("food"):
                self.names[r["fdc_id"]] = words(r["description"])
            for r in table("food_portion"):
                if legacy:
                    amount, what = float(r["amount"] or 1), r["modifier"]
                else:
                    m = re.match(r"([\d.]+) (.*)", r["portion_description"])
                    amount, what = (float(m[1]), m[2]) if m else (1, r["portion_description"])
                entry = (int(r["seq_num"] or 99), what.strip(), float(r["gram_weight"]) / (amount or 1))
                self.portions[r["fdc_id"]].append(entry)
            for r in table("food_nutrient"):
                if r["fdc_id"] in wanted:
                    n = r["nutrient_id"]
                    self.values[r["fdc_id"]][numbers[n] if legacy else n] = number(r["amount"])
        for p in self.portions.values():
            p.sort()
        self.words = [(re.compile(w), en, de) for w, en, de in read_list("portion-words.tsv", 3)]

    def check(self, fdc_id, name=None):
        """The food exists and is still the one meant."""
        if fdc_id not in self.names:
            stop(f"USDA has no food {fdc_id}")
        if name is not None and self.names[fdc_id] != name:
            stop(f"USDA food {fdc_id} is now called {self.names[fdc_id]!r}, not {name!r}")

    def portion_cell(self, fdc_id):
        out = {}
        for pattern, en, de in self.words:
            grams = next((g for _, what, g in self.portions[fdc_id] if pattern.search(what)), None)
            if grams is not None:
                out.setdefault(en, f"{en}|{de}|{grams:.4g}")
        return ";".join(list(out.values())[:5])

    def density(self, fdc_id):
        """Grams per ml, from the weight of a cup or a fluid ounce."""
        for what, ml in (("cup", 236.588), ("cup (8 fl oz)", 236.588), ("fl oz", 29.5735),
                         ("fl oz (no ice)", 29.5735), ("tbsp", 14.787)):
            for _, name, grams in self.portions[fdc_id]:
                if name == what:
                    return f"{grams / ml:.3f}"
        stop(f"USDA food {fdc_id} has no weight for a volume")


# ---- the table ----


def build(folder):
    archives = {}
    for name, expected in SHA256.items():
        path = folder / f"{name}.zip"
        if not path.is_file():
            stop(f"{path} is missing")
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            stop(f"{path.name} isn't the file this was written for (SHA-256 differs)")
        archives[name] = zipfile.ZipFile(path)

    extra = list(read_list("usda.tsv", 3))
    usda = Usda({n: archives[n] for n in (LEGACY, SURVEY)}, {x[0] for x in extra})
    every, foods = read_bls(archives[BLS])

    everyday = {}
    kept = {f.code: f for f in foods}
    for place, (code, name, own, fdc_id) in enumerate(read_list("everyday.tsv", 4), 1):
        if code not in kept or kept[code].de != name:
            now = next((f.de for f in every if f.code == code), None)
            stop(f"everyday.tsv: {code} {name!r} is {now!r} in BLS, or was left out")
        if code in everyday:
            stop(f"everyday.tsv has {code} twice")
        portions = ""
        if fdc_id:
            usda.check(fdc_id)
            portions = usda.portion_cell(fdc_id)
            if not portions:
                stop(f"everyday.tsv: USDA food {fdc_id} has no portion for {name!r}")
        everyday[code] = [own, str(place), portions]

    liquids = []
    for code, has, hasnt, fdc_id, name in read_list("liquids.tsv", 5):
        usda.check(fdc_id, name)
        used = [re.compile(code), re.compile(has), re.compile(hasnt or "(?!)"), usda.density(fdc_id)]
        liquids.append(used)

    def density(f):
        # Q: oils, R: vinegar and sauces, S: honey and syrup.
        how = "s" if f.code[0] in "QRS" else "d"
        for code, has, hasnt, grams in liquids:
            if code.search(f.code) and has.search(f.de) and not hasnt.search(f.de):
                return how + grams
        return ""

    rows = []
    for f in foods:
        own = everyday.get(f.code, ["", "", ""])
        rows.append([f.code, f.de, f.en, *own, density(f), *(f.values[k] for k in BLS_KEYS)])
    for fdc_id, name, own in extra:
        usda.check(fdc_id, name)
        liquid = ""
        if re.search("drink|kombucha", name, re.I):
            liquid = "d" + usda.density(fdc_id)
        elif name.startswith("Oil"):
            liquid = "s" + usda.density(fdc_id)
        values = [usda.values[fdc_id].get(k, "") for k in USDA_KEYS]
        rows.append([fdc_id, "", name, own, USDA_PLACE, usda.portion_cell(fdc_id), liquid, *values])

    for r in rows:
        if not r[7]:
            stop(f"{r[0]} has no energy value")
        if any(c in cell for cell in r for c in "\t\n"):
            stop(f"{r[0]} has a tab or line break in it")
    head = [*HEADER, str(len(foods)), str(len(extra))]
    return "\n".join("\t".join(line) for line in [head, *zip(*rows)]), rows


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    text, rows = build(pathlib.Path(sys.argv[1]))
    raw = text.encode()
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_bytes(gzip.compress(raw, 9, mtime=0))
    size = OUT.stat().st_size
    print(f"{len(rows)} foods, {len(raw) / 1e6:.1f} MB, {size / 1024:.0f} KB compressed: {OUT}")


if __name__ == "__main__":
    main()
