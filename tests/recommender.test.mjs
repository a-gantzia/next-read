import assert from "node:assert/strict";
import { test } from "node:test";

import { recommend, searchBooks, seriesOf } from "../site/recommender.js";

// 4 books. Book 0 links to 1 (0.5) and 2 (0.2); book 1 links to 2 (0.4) and 3 (0.1).
const model = {
  indptr: new Uint32Array([0, 2, 4, 4, 4]),
  indices: new Uint16Array([1, 2, 2, 3]),
  weights: new Float32Array([0.5, 0.2, 0.4, 0.1]),
  popularity: new Float32Array([10, 10, 1000, 10]),
  books: [
    { id: 0, title: "Alpha (Saga, #1)", author: "A" },
    { id: 1, title: "Beta (Saga, #2)", author: "B" },
    { id: 2, title: "Gamma", author: "Tolkien" },
    { id: 3, title: "Delta", author: "D" },
  ],
};

test("scores sum over picked books and exclude the picks", () => {
  const recs = recommend(model, [0, 1], { hideSeries: false });
  assert.deepEqual(
    recs.map((r) => r.id),
    [2, 3]
  );
  assert.ok(Math.abs(recs[0].raw - 0.6) < 1e-6);
  assert.equal(recs[0].because, 1); // 0.4 from book 1 beats 0.2 from book 0
});

test("hides other books from a picked series", () => {
  const recs = recommend(model, [0]);
  assert.deepEqual(
    recs.map((r) => r.id),
    [2]
  );
});

test("novelty discounts very popular books", () => {
  const plain = recommend(model, [1], { hideSeries: false });
  const novel = recommend(model, [1], { hideSeries: false, novelty: 1 });
  assert.equal(plain[0].id, 2);
  assert.equal(novel[0].id, 3);
});

test("series parsing", () => {
  assert.equal(seriesOf("The Two Towers (The Lord of the Rings, #2)"), "the lord of the rings");
  assert.equal(seriesOf("A Storm of Swords (A Song of Ice and Fire, #3: Part 2 of 2)"), "a song of ice and fire");
  assert.equal(seriesOf("The Great Gatsby"), null);
});

test("search matches all words across title and author", () => {
  assert.deepEqual(
    searchBooks(model.books, "gamma tolk").map((b) => b.id),
    [2]
  );
  assert.deepEqual(searchBooks(model.books, "a"), []);
});
