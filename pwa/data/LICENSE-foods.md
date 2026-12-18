# The food table (foods.bin)

`foods.bin` holds 6,661 foods from two public sources. `scripts/foods/build.py` makes it from the official files.

## Bundeslebensmittelschlüssel (BLS), 6,628 foods

Max Rubner-Institut: Bundeslebensmittelschlüssel (BLS), version 4.0, Karlsruhe 2025. https://www.blsdb.de

Licensed under [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). **The data was changed**:

- 512 of the 7,140 foods are left out: baby food, fillings for baking, some fat grades and additives, and frozen foods that are also listed fresh with the same values.
- 25 of the 138 nutrients are kept, without the notes on where each value comes from. Values are written with up to six digits.
- Amounts given as traces, or as below the limit of detection or of quantification, are stored as 0. Missing values stay missing.
- Search words and an order of everyday foods were added (`scripts/foods/everyday.tsv`).
- Weights of portions and densities were added from USDA FoodData Central (`scripts/foods/liquids.tsv`, `scripts/foods/portion-words.tsv`).

The Max Rubner-Institut has not checked or endorsed these changes or Macrolog.

## USDA FoodData Central, 33 foods, portions and densities

U.S. Department of Agriculture, Agricultural Research Service: FoodData Central. https://fdc.nal.usda.gov. SR Legacy (April 2018) and FNDDS 2021–2023 (October 2024).

Public domain, published under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Changed in the same way: 21 nutrients are kept, portion names are shortened and translated into German, and German search words were added (`scripts/foods/usda.tsv`).
