# Tax helper: the rules behind the Tax tab

What the Tax tab on the Investments page assumes about Czech income tax, checked on 22 December 2026 for a private person whose securities are not business assets. The rules are in [helper/investment_tax.py](../../src/backend/helper/investment_tax.py), the what-if in [lib/investments/tax.ts](../../src/frontend/src/lib/investments/tax.ts).

The full text of the law could not be opened from where this was written. The wording below comes from the Financial Administration's pages, its instruction D-59 and tax publications that quote the law.

## The rules

| # | Rule | How sure |
|---|---|---|
| 1 | The 100 000 Kč limit counts the full amount received, not the profit | Sure |
| 2 | Sales already exempt after three years count toward the limit too | Quite sure |
| 3 | Over the limit, the whole gain on younger pieces is taxed, not only the excess | Sure |
| 4 | FIFO is accepted. The law doesn't order a method, and advisers name others | Sure that it is accepted |
| 5 | Three years are counted between settlement days | Quite sure |
| 6 | 15 %, and 23 % above 1 762 812 Kč of yearly tax base (2026). Losses reduce gains of the same year only | Sure |
| 7 | The 40 million Kč cap no longer applies to securities from 2026 | Sure |

**1. Limit.** § 4(1)(t) of the Income Tax Act exempts sales "pokud jejich úhrn u poplatníka nepřesáhne ve zdaňovacím období částku 100 000 Kč" ([Financial Administration](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/fyzicke-osoby/ostatni)). It is income, not gain: "Počítá se celková prodejní cena, ne jen váš zisk" ([e15](https://www.e15.cz/zdaneni-akcii-dividend-danove-priznani-2026)).

**2. Exempt sales count.** The law says "jejich úhrn" with no exception for sales that pass the three-year test. The Financial Administration adds "Osvobození z titulu výše příjmu a časového testu nelze kombinovat" ([same page](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/fyzicke-osoby/ostatni), also [instruction D-59](https://vlada.gov.cz/assets/ppov/rnno/aktuality/Pokyn_GFR-D-59.pdf), on § 4, point 20). Publications say it outright: "Do úhrnu příjmů se započítávají veškeré příjmy z prodeje cenných papírů, tedy i ty, které mohou být osvobozeny" ([Pohoda](https://portal.pohoda.cz/dane-ucetnictvi-mzdy/dan-z-prijmu/zdaneni-cennych-papiru-u-fyzickych-osob)) and "Do limitu 100 000 Kč se ale takový prodej pořád počítá" ([Fisco](https://fisco.cz/blog/3lety-test/)). We found no paper of the tax advisers' coordination committee on it and no source saying the opposite. This is also the cautious reading.

**3. Whole gain.** Follows from "nepřesáhne": over the limit the exemption doesn't apply at all. Patria's example has 120 000 Kč of sales, 90 000 of them held long enough, and "není možné zbývající částku 30 000 Kč osvobodit od daně" ([Patria 2024](https://cdn.patria.cz/Danove-principy-2024-FO.pdf)).

**4. Which pieces are sold.** Patria calculates with FIFO, names "vážený aritmetický průměr" and an order chosen by the taxpayer as other options, and asks for the choice to be used "konzistentně" ([Patria 2024](https://cdn.patria.cz/Danove-principy-2024-FO.pdf)). [Daně se Standou](https://danesestandou.cz/zdaneni-cennych-papiru-pro-pokrocile/) lists the same freedom. Finex claims "finanční správa vyžaduje aplikaci účetní metody FIFO" ([Finex](https://finex.cz/jak-danit-prijmy-z-obchodovani-akcii/)), without a source. Either way FIFO is safe.

**5. Three years.** § 4(1)(u): exempt "přesáhne-li doba mezi nabytím a úplatným převodem tohoto cenného papíru při jeho úplatném převodu dobu 3 let" ([Money](https://money.cz/novinky-a-tipy/dane/osvobozeni-prijmu-z-prodeje-cennych-papiru-a-obchodnich-podilu-v-roce-2025/)). It must exceed three years, so the first tax-free day is the day after the third anniversary. Advisers count from settlement: "Rozhodující je datum vypořádání (settlement), ne datum zadání pokynu" ([Fisco](https://fisco.cz/blog/3lety-test/)), and Patria uses settlement for the year of the sale as well: "Příjmy zahrnované do přiznání za daný rok a k posouzení časového testu se řídí datem vypořádání prodeje cenného papíru" ([Patria 2024](https://cdn.patria.cz/Danove-principy-2024-FO.pdf)). We found no official statement on it.

- Europe settles two working days after the trade. From 11 October 2027 it is one, under [Regulation (EU) 2025/2075](https://finreg.aoshearman.com/regulation-to-shorten-settlement-cycle-to-t1-publ).
- The US settles after one working day [since 28 May 2024](https://www.sec.gov/exams/educationhelpguidesfaqs/t1-faq).

**6. Rate, losses, currency.**

- The 23 % rate starts at 36 average wages: 1 762 812 Kč for 2026 and 1 859 868 Kč for 2027 ([Podnikatel.cz](https://www.podnikatel.cz/clanky/od-jake-vyse-mzdy-a-prijmu-se-bude-v-roce-2027-platit-23-sazba-dane-z-prijmu/)).
- "Poplatník může proti čistému zisku z jedné transakce uplatnit čistou ztrátu z jiné transakce s cennými papíry", but not from exempt sales ([Patria](https://cdn.patria.cz/Jak-na-dane.pdf)). A loss for the whole year is ignored: "k rozdílu se nepřihlíží" ([Financial Administration](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/fyzicke-osoby/ostatni)).
- Either the yearly uniform rate published by the tax office or the Czech National Bank's daily rate, never both in one year: "obě metody nelze kombinovat" ([Pohoda](https://portal.pohoda.cz/zakon-a-pravo/finance-a-dane/zdaneni-prijmu-z-prodeje-cennych-papiru/)).

**7. Cap.** "Od 1. ledna 2026 se ruší limit 40 milionů korun pro osvobození příjmů fyzických osob z prodeje cenných papírů". It stays for crypto ([Financial Administration](https://financnisprava.gov.cz/cs/financni-sprava/media-a-verejnost/tiskove-zpravy-gfr/tiskove-zpravy-2026/danove-novinky-pro-rok-2026)).

## What the app simplifies

- Always 15 %. The app doesn't know the user's other income.
- Money already paid in CZK is used as Trading 212 charged it. Other currencies use the European Central Bank's rate of the day of the trade, which is close to but not the same as the Czech National Bank's.
- Trading 212 reports a sale after its conversion fee, so the amount counted toward the limit can be up to about 0.15 % too low.
- A sale counts as tax-free from the day of the order on, although the settlement day would allow it one or two days earlier.
- Settlement skips weekends and the regular closing days of the European, British or US market. One-off closures are not known. A US security priced in dollars counts as US, everything unclear as European, which settles later.
- FIFO runs per ISIN across exchanges at Trading 212, and separately for each holding typed in by hand.
- Splits keep the purchase date and total cost. Spin-offs, mergers and pieces received for free are not read. Such a holding is shown as incomplete.

## Where purchases come from

- **Trading 212 API** (`GET /equity/history/orders`, key permission "History - Orders"): read during the sync, at most 15 pages or 30 seconds per run, continuing in the next one.
- **Trading 212 CSV exports**, uploaded on the tab. Overlapping files and orders the API already gave are recognised by ISIN, side, second and quantity.
- **Holdings typed in by hand**: purchases only.

A holding's purchases are "complete" when purchases minus sales equal what Trading 212 says is owned. The what-if is offered only then.
