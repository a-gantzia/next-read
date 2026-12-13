# 📚 Next Read

**Live app: [a-gantzia.github.io/next-read](https://a-gantzia.github.io/next-read/)**

Pick a few books you loved and get personal recommendations from a model trained on
**6 million ratings** by 53,000 readers. The whole model runs in your browser: there is no
server, and nothing you pick leaves the page.

## Results

Offline evaluation on 5,337 readers the model never saw. Each reader's liked books (rated 4
or 5) are split in half; the model sees one half and has to find the other half in its top 20.

<p align="center"><img src="reports/recall.png" width="620" alt="Recall at 20 by model"/></p>

| Model | Recall@20 | NDCG@20 |
|---|---|---|
| Most popular | 13.4% | 15.5% |
| Item kNN (cosine, 100 neighbours) | 33.4% | 38.0% |
| EASE (full 10k x 10k) | **45.4%** | **50.1%** |
| EASE, 60 links per book (shipped to the browser) | 44.3% | 49.0% |
| *App-like: only 3 books given* | | |
| Most popular | 12.0% | 13.2% |
| EASE, 60 links per book | 17.8% | 19.8% |

Cutting the model to each book's 60 strongest links keeps **97.5%** of its recall and shrinks it
from 400 MB to **3.6 MB**, small enough to ship to a phone.

## How it works

1. **Data.** [goodbooks-10k](https://github.com/zygmuntz/goodbooks-10k): 6M ratings of the
   10,000 most-rated books on Goodreads. A rating of 4 or 5 counts as a like (4.1M likes).
2. **Model.** [EASE](https://arxiv.org/abs/1905.03375) (Steck, 2019) learns an item-item weight
   matrix with a closed form, `B = I - P / diag(P)`, where `P = (XᵀX + λI)⁻¹` and the diagonal is
   forced to zero so a book can't recommend itself. One 10k x 10k matrix inverse, well under
   a minute on a laptop.
3. **Compression.** Each book keeps its 60 largest weights, stored as CSR arrays
   (`uint32` offsets, `uint16` book ids, `float32` weights).
4. **Inference in the browser.** A reader's score for a book is the sum of the rows of the books
   they picked, so recommending is one sparse pass in JavaScript, in a few milliseconds. The
   pick that contributes most becomes the "Because you liked…" explanation.
5. **Controls.** A "hidden gems" slider divides scores by a power of each book's popularity, and
   other books from a series you picked can be skipped so you don't just get the sequels.

## Run it

```bash
make train    # clones goodbooks-10k, trains, evaluates, exports site/data, ~1 minute
make lint     # ruff for Python, ESLint for the browser code
make test     # Python tests for training, Node tests for the browser scorer
make serve    # http://localhost:8000
```

`training/recsys.py` holds the data split, the three models, the evaluation and the export.
`site/recommender.js` is the browser scorer, shared by the page and the Node tests. Every pull
request runs both linters, the tests and a consistency check on the shipped model files; every push
to `main` also deploys `site/` to GitHub Pages. Dependabot proposes monthly dependency updates.

## Licence

Code: MIT. The dataset and the model files derived from it in `site/data` are
CC BY-SA 4.0, from goodbooks-10k by Zygmunt Zając. Covers and book links point to Goodreads.
