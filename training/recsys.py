"""Train and evaluate book recommenders on goodbooks-10k, then export one for the browser.

Models (all implicit feedback: a rating of 4 or 5 counts as "liked"):

* popularity: most-liked books overall. The baseline to beat.
* item_knn: cosine similarity between books' liker sets.
* ease: EASE (Steck, 2019), a linear item-item model with a closed-form solution,
  B = I - P / diag(P) with P = (X^T X + lambda I)^-1. Strong on this kind of data and,
  for the browser, inference is just summing the rows of the books you picked.

Evaluation is user-based: 10% of users are held out, half of each held-out user's liked
books are shown to the model, and we measure how many of the hidden half land in the top
20 (Recall@20, NDCG@20). Books the user already gave are never recommended.
"""

from __future__ import annotations

import argparse
import json
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import scipy.sparse as sp

LIKE_THRESHOLD = 4


@dataclass
class Data:
    X_train: sp.csr_matrix  # train users x books, 1 = liked
    X_fold_in: sp.csr_matrix  # held-out users, visible half
    X_hidden: sp.csr_matrix  # held-out users, hidden half
    n_books: int


def load_likes(ratings_csv: str | Path) -> pd.DataFrame:
    df = pd.read_csv(ratings_csv, dtype={"user_id": "int32", "book_id": "int32", "rating": "int8"})
    likes = df[df.rating >= LIKE_THRESHOLD].drop_duplicates(["user_id", "book_id"])
    return likes


def to_matrix(likes: pd.DataFrame, n_books: int) -> tuple[sp.csr_matrix, np.ndarray]:
    users, uidx = np.unique(likes.user_id.to_numpy(), return_inverse=True)
    X = sp.csr_matrix(
        (np.ones(len(likes), dtype=np.float32), (uidx, likes.book_id.to_numpy() - 1)),
        shape=(len(users), n_books),
    )
    return X, users


def split_users(
    X: sp.csr_matrix,
    test_frac: float = 0.1,
    min_likes: int = 4,
    seed: int = 0,
    max_visible: int | None = None,
) -> Data:
    rng = np.random.default_rng(seed)
    counts = np.diff(X.indptr)
    eligible = np.flatnonzero(counts >= min_likes)
    test = rng.choice(eligible, size=int(len(eligible) * test_frac), replace=False)
    is_test = np.zeros(X.shape[0], bool)
    is_test[test] = True
    X_train = X[~is_test]

    rows_in, rows_out = [], []
    for u in test:
        items = X.indices[X.indptr[u] : X.indptr[u + 1]].copy()
        rng.shuffle(items)
        half = len(items) // 2
        shown = half if max_visible is None else min(half, max_visible)
        rows_in.append(items[:shown])
        rows_out.append(items[half:])

    def _mk(rows):
        indptr = np.r_[0, np.cumsum([len(r) for r in rows])]
        idx = np.concatenate(rows)
        return sp.csr_matrix(
            (np.ones(len(idx), np.float32), idx, indptr), shape=(len(rows), X.shape[1])
        )

    return Data(X_train, _mk(rows_in), _mk(rows_out), X.shape[1])


# ---------------------------------------------------------------- models


class Popularity:
    name = "popularity"

    def fit(self, X):
        self.pop = np.asarray(X.sum(0)).ravel().astype(np.float32)
        return self

    def score(self, X_in):
        return np.tile(self.pop, (X_in.shape[0], 1))


class ItemKNN:
    name = "item_knn"

    def __init__(self, k: int = 100):
        self.k = k

    def fit(self, X):
        norms = np.sqrt(np.asarray(X.multiply(X).sum(0)).ravel()) + 1e-9
        Xn = X @ sp.diags(1 / norms)
        S = (Xn.T @ Xn).toarray().astype(np.float32)
        np.fill_diagonal(S, 0)
        self.S = keep_top_k(S, self.k)
        return self

    def score(self, X_in):
        return np.asarray((X_in @ self.S).todense()) if sp.issparse(self.S) else X_in @ self.S


class EASE:
    name = "ease"

    def __init__(self, lam: float = 500.0):
        self.lam = lam

    def fit(self, X):
        G = (X.T @ X).toarray().astype(np.float64)
        G[np.diag_indices_from(G)] += self.lam
        P = np.linalg.inv(G)
        B = -P / np.diag(P)
        np.fill_diagonal(B, 0)
        self.B = B.astype(np.float32)
        return self

    def score(self, X_in):
        return np.asarray(X_in @ self.B)


class SparseEASE:
    """EASE with each book's row cut to its ``k`` largest weights: what the browser runs."""

    name = "ease_sparse"

    def __init__(self, dense: EASE, k: int = 60):
        self.k = k
        self.B = keep_top_k(dense.B, k)

    def score(self, X_in):
        return np.asarray((X_in @ self.B).todense())


def keep_top_k(M: np.ndarray, k: int) -> sp.csr_matrix:
    """Keep the k largest entries of each row (by value) as a sparse matrix."""
    n = M.shape[0]
    idx = np.argpartition(-M, kth=min(k, M.shape[1] - 1), axis=1)[:, :k]
    vals = np.take_along_axis(M, idx, axis=1)
    keep = vals > 0
    rows = np.repeat(np.arange(n), k).reshape(n, k)
    return sp.csr_matrix((vals[keep], (rows[keep], idx[keep])), shape=M.shape, dtype=np.float32)


# ---------------------------------------------------------------- evaluation


def evaluate(model, data: Data, k: int = 20, batch: int = 2000) -> dict:
    recalls, ndcgs = [], []
    discounts = 1 / np.log2(np.arange(2, k + 2))
    for start in range(0, data.X_fold_in.shape[0], batch):
        X_in = data.X_fold_in[start : start + batch]
        hidden = data.X_hidden[start : start + batch]
        scores = model.score(X_in).astype(np.float32)
        scores[X_in.nonzero()] = -np.inf  # never recommend what the user gave us
        top = np.argpartition(-scores, k, axis=1)[:, :k]
        order = np.argsort(-np.take_along_axis(scores, top, 1), axis=1)
        top = np.take_along_axis(top, order, 1)
        for i in range(top.shape[0]):
            truth = set(hidden.indices[hidden.indptr[i] : hidden.indptr[i + 1]])
            hits = np.array([b in truth for b in top[i]])
            recalls.append(hits.sum() / min(k, len(truth)))
            ideal = discounts[: min(k, len(truth))].sum()
            ndcgs.append((hits * discounts).sum() / ideal)
    return {f"recall@{k}": float(np.mean(recalls)), f"ndcg@{k}": float(np.mean(ndcgs))}


# ---------------------------------------------------------------- export


def export(model: SparseEASE, books_csv: str | Path, pop: np.ndarray, out: Path) -> dict:
    """Write books.json plus the sparse model as compact binary files for the browser."""
    out.mkdir(parents=True, exist_ok=True)
    books = pd.read_csv(books_csv)
    records = []
    for r in books.itertuples():
        img = r.image_url if isinstance(r.image_url, str) and "nophoto" not in r.image_url else ""
        year = int(r.original_publication_year) if pd.notna(r.original_publication_year) else None
        records.append(
            {
                "id": int(r.book_id) - 1,
                "title": r.title,
                "author": r.authors.split(",")[0],
                "year": year,
                "rating": float(r.average_rating),
                "img": img,
                "gr": int(r.goodreads_book_id),
            }
        )
    (out / "books.json").write_text(json.dumps(records, ensure_ascii=False, separators=(",", ":")))

    B = model.B.tocsr()
    B.sort_indices()
    B.indptr.astype(np.uint32).tofile(out / "ease_indptr.bin")
    B.indices.astype(np.uint16).tofile(out / "ease_indices.bin")
    B.data.astype(np.float32).tofile(out / "ease_weights.bin")
    pop.astype(np.float32).tofile(out / "popularity.bin")
    meta = {"n_books": int(B.shape[0]), "nnz": int(B.nnz), "k": model.k}
    (out / "model.json").write_text(json.dumps(meta))
    return meta


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--data-dir", required=True, help="folder with goodbooks-10k ratings.csv, books.csv"
    )
    ap.add_argument("--out", default="site/data")
    ap.add_argument("--report", default="reports/metrics.json")
    ap.add_argument("--lam", type=float, default=500.0)
    ap.add_argument("--k", type=int, default=60)
    args = ap.parse_args(argv)

    t0 = time.time()
    data_dir = Path(args.data_dir)
    likes = load_likes(data_dir / "ratings.csv")
    X, _ = to_matrix(likes, n_books=10_000)
    data = split_users(X)
    print(f"{X.shape[0]:,} users, {X.nnz:,} likes; {data.X_fold_in.shape[0]:,} held-out users")

    results = {}
    pop = Popularity().fit(data.X_train)
    results["popularity"] = evaluate(pop, data)
    print("popularity", results["popularity"])
    knn = ItemKNN().fit(data.X_train)
    results["item_knn"] = evaluate(knn, data)
    print("item_knn", results["item_knn"])
    ease = EASE(args.lam).fit(data.X_train)
    results["ease"] = evaluate(ease, data)
    print("ease", results["ease"])
    sparse = SparseEASE(ease, args.k)
    results["ease_sparse"] = evaluate(sparse, data)
    print("ease_sparse", results["ease_sparse"])

    # App-like setting: a visitor picks only 3 books. Same held-out users, 3 visible likes.
    few = split_users(X, max_visible=3)
    results["popularity_3_books"] = evaluate(pop, few)
    results["ease_sparse_3_books"] = evaluate(sparse, few)
    print("3 books:", results["popularity_3_books"], results["ease_sparse_3_books"])

    # Refit on everyone for the shipped model.
    full = SparseEASE(EASE(args.lam).fit(X), args.k)
    meta = export(full, data_dir / "books.csv", Popularity().fit(X).pop, Path(args.out))
    report = {
        "users": int(X.shape[0]),
        "likes": int(X.nnz),
        "held_out_users": int(data.X_fold_in.shape[0]),
        "lambda": args.lam,
        "k_per_book": args.k,
        "results": results,
        "export": meta,
        "seconds": round(time.time() - t0, 1),
    }
    Path(args.report).parent.mkdir(parents=True, exist_ok=True)
    Path(args.report).write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
