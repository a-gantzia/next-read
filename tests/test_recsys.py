import sys
from pathlib import Path

import numpy as np
import pandas as pd
import scipy.sparse as sp

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
import recsys


def toy_matrix(seed=0, n_users=3000):
    """Two taste clusters: books 0-9 are liked together, and so are books 10-19."""
    rng = np.random.default_rng(seed)
    rows, cols = [], []
    for u in range(n_users):
        group = rng.integers(0, 2) * 10
        liked = rng.choice(np.arange(group, group + 10), size=6, replace=False)
        rows += [u] * len(liked)
        cols += list(liked)
    return sp.csr_matrix((np.ones(len(rows), np.float32), (rows, cols)), shape=(n_users, 20))


def test_load_likes_keeps_4_and_5(tmp_path):
    p = tmp_path / "ratings.csv"
    pd.DataFrame(
        {"user_id": [1, 1, 2, 2, 2], "book_id": [1, 2, 1, 3, 3], "rating": [5, 3, 4, 4, 4]}
    ).to_csv(p, index=False)
    likes = recsys.load_likes(p)
    assert sorted(zip(likes.user_id, likes.book_id, strict=True)) == [(1, 1), (2, 1), (2, 3)]


def test_split_hides_half_of_each_test_user():
    X = toy_matrix()
    data = recsys.split_users(X, test_frac=0.2)
    assert data.X_train.shape[0] + data.X_fold_in.shape[0] == X.shape[0]
    shown, hidden = data.X_fold_in.getnnz(1), data.X_hidden.getnnz(1)
    assert (shown == 3).all() and (hidden == 3).all()
    assert data.X_fold_in.multiply(data.X_hidden).nnz == 0


def test_ease_learns_clusters_and_beats_popularity():
    data = recsys.split_users(toy_matrix(), test_frac=0.2)
    ease = recsys.EASE(lam=10).fit(data.X_train)
    assert np.allclose(np.diag(ease.B), 0)
    assert ease.B[:10, :10].sum() > 10 * abs(ease.B[:10, 10:].sum())
    pop = recsys.evaluate(recsys.Popularity().fit(data.X_train), data, k=3)
    eas = recsys.evaluate(ease, data, k=3)
    # Within a cluster the hidden books are interchangeable, so the best possible recall@3
    # is 3/7 (3 hidden among 7 unseen cluster books). Popularity can't tell clusters apart.
    assert eas["recall@3"] > 0.38
    assert eas["recall@3"] > 1.8 * pop["recall@3"]


def test_keep_top_k_and_sparse_model_match_dense_ranking():
    data = recsys.split_users(toy_matrix(), test_frac=0.2)
    ease = recsys.EASE(lam=10).fit(data.X_train)
    sparse = recsys.SparseEASE(ease, k=9)
    assert sparse.B.getnnz(1).max() <= 9
    assert recsys.evaluate(sparse, data, k=3)["recall@3"] > 0.38


def test_export_writes_browser_files(tmp_path):
    X = toy_matrix()
    model = recsys.SparseEASE(recsys.EASE(lam=10).fit(X), k=5)
    books = pd.DataFrame(
        {
            "book_id": range(1, 21),
            "goodreads_book_id": range(100, 120),
            "authors": ["A, B"] * 20,
            "original_publication_year": [2000.0] * 19 + [np.nan],
            "title": [f"Book {i}" for i in range(20)],
            "average_rating": [4.0] * 20,
            "image_url": ["https://x/nophoto.png"] + ["https://x/a.jpg"] * 19,
        }
    )
    books.to_csv(tmp_path / "books.csv", index=False)
    meta = recsys.export(model, tmp_path / "books.csv", np.ones(20), tmp_path / "out")
    out = tmp_path / "out"
    indptr = np.fromfile(out / "ease_indptr.bin", np.uint32)
    assert len(indptr) == 21 and indptr[-1] == meta["nnz"]
    assert len(np.fromfile(out / "ease_indices.bin", np.uint16)) == meta["nnz"]
    text = (out / "books.json").read_text()
    assert '"img":""' in text and '"author":"A"' in text
