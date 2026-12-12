// Scoring for the sparse EASE model. Pure functions, so they run in the browser and in Node tests.
//
// The model is a sparse item-item weight matrix B in CSR form: for book i, its neighbours are
// indices[indptr[i] .. indptr[i+1]) with weights in the same range. A reader's score for book j
// is the sum of B[i][j] over the books i they picked.

export function seriesOf(title) {
  // "The Two Towers (The Lord of the Rings, #2)" -> "the lord of the rings"
  const m = /\(([^()#]+),\s*#[^)]*\)\s*$/.exec(title || "");
  return m ? m[1].trim().toLowerCase() : null;
}

export function recommend(model, picked, options = {}) {
  const { indptr, indices, weights, popularity, books } = model;
  const { n = 24, novelty = 0, hideSeries = true } = options;
  const nBooks = indptr.length - 1;
  const score = new Float32Array(nBooks);
  const bestWeight = new Float32Array(nBooks);
  const because = new Int32Array(nBooks).fill(-1);

  for (const i of picked) {
    for (let p = indptr[i]; p < indptr[i + 1]; p++) {
      const j = indices[p];
      const w = weights[p];
      score[j] += w;
      if (w > bestWeight[j]) {
        bestWeight[j] = w;
        because[j] = i;
      }
    }
  }

  const exclude = new Set(picked);
  const pickedSeries = new Set();
  if (hideSeries && books) {
    for (const i of picked) {
      const s = seriesOf(books[i]?.title);
      if (s) pickedSeries.add(s);
    }
  }

  const out = [];
  for (let j = 0; j < nBooks; j++) {
    if (score[j] <= 0 || exclude.has(j)) continue;
    if (pickedSeries.size && pickedSeries.has(seriesOf(books[j]?.title))) continue;
    // novelty in [0, 1]: 0 ranks by the model alone, higher values discount very popular books.
    const adjusted = score[j] / Math.pow((popularity ? popularity[j] : 0) + 50, novelty * 0.6);
    out.push({ id: j, score: adjusted, raw: score[j], because: because[j] });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, n);
}

export function searchBooks(books, query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const hits = [];
  for (const b of books) {
    const hay = `${b.title} ${b.author}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) {
      // Prefer title-prefix matches, then the more widely read book (lower id = more ratings).
      const rank = (b.title.toLowerCase().startsWith(q) ? 0 : 1) * 1e6 + b.id;
      hits.push([rank, b]);
    }
  }
  hits.sort((a, b) => a[0] - b[0]);
  return hits.slice(0, limit).map((h) => h[1]);
}
