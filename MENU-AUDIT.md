# RaiRock menu photo check

Source: the four images supplied in this conversation. Images 1 and 2 are
identical and were counted once. Every bullet in the three distinct pages is
represented in `rairock-menu.js`.

| Photo section | Printed entries | POS choices |
| --- | ---: | ---: |
| Seafood | 22 | 22 |
| Kambing | 5 | 5 |
| Chicken | 15 | 16 |
| Beef | 10 | 10 |
| Breakfast (8 AM to 10 AM) | 3 | 3 |
| Salads / Vegetarian | 10 | 10 |
| Snacks / Kids Menu | 10 | 10 |
| Dessert | 4 | 4 |
| Rai Rock Sizzling Specials | 7 | 7 |
| Pasta, Noodles & Rice | 16 | 16 |
| Pusit / Squid, by weight | 3 | 3 |
| Tuna Buntot, by weight | 4 | 4 |
| Tuna Panga, by weight | 3 | 3 |
| Tuna Belly, by weight | 5 | 5 |
| Bagaybay, by weight | 1 | 1 |
| Kitong, by weight | 4 | 4 |
| Shrimps, by weight | 6 | 6 |
| Lapu, by weight | 4 | 4 |
| Bihod, by weight | 3 | 3 |
| Pompano, by weight | 5 | 5 |
| Creamy Dory, by weight | 4 | 4 |
| Beers | 7 | 8 |
| Liquor / Wine | 12 | 18 |
| Appetizers | 3 | 3 |
| **Total** | **166** | **174** |

There are **42 dishes sold by weight** and **132 choices with printed prices**.
The weight section continues into the right column of its image.

## Serving and transcription decisions

- Rai Rock Fried Chicken: Medium ₱398 and Full ₱798 are separate choices.
- San Mig Lemon and San Mig Apple are separate choices, both ₱80.
- All 12 liquor/wine bottle choices are included. The six printed alternatives
  are also included: Mojitos Gold Teq **3 shots ₱68**, Tequila J.C Special
  **1 shot ₱158**, Fundador **1 glass ₱88**, Chivas Regal **1 glass ₱245**,
  Absolut **1 shot ₱128**, and Black Label **1 glass ₱268**.
- The image's “TUNE BELLY ADOBO” is entered as “Tuna Belly Adobo.”
- “Inj Beef Burger,” “Ceasar,” “Cheezy,” “Malasogue,” and “V.M” are retained
  from the image without inventing an expansion or recipe.
- Sizzling Mixed Seafood is ₱413, Spaghetti ₱212, Rice Noodles ₱350,
  and 1 Cup Rice ₱70, matching the supplied images.
- Breakfast's 8–10 AM note is retained in the category. The POS does not
  automatically prevent staff from selling it outside those hours.
- The printed Bihod note says Adobong Bihod is best enjoyed mixed with Bagaybay;
  it is a serving suggestion, not another purchasable item.

## Employee pricing

Selecting any food opens **Weight / price** and requires the employee's final
price for one portion. Weight and unit may both be blank, including for dishes
listed by weight. If a weight is entered, it must be positive and use `g` or `kg`.
There is no price-per-kg calculation.
Different portions of the same dish stay separate. Quantity means the number
of identical portions; the entered weight and price apply to each portion.

Printed menu prices remain visible as a reference. Staff can select **Weight / price**
in the cart to edit a portion. Beers and liquor/wine still add at their menu price.
New menu requests can also be marked **By weight**.

Measured weights and manually entered prices persist through checkout,
offline syncing, receipt edits, printing, kitchen tickets, and admin receipt
details. Sales summaries continue to group by the dish's menu ID.

The catalog import runs on server startup, adds missing menu rows, and keeps
existing staff items, receipt history, availability and edited prices.
