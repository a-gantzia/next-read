import { recommend, searchBooks } from "./recommender.js";
import { initExplain } from "./explain.js";

initExplain();

const $ = (id) => document.getElementById(id);
const STARTERS = [1, 0, 9, 12, 6, 29, 38, 46, 53, 10, 69, 3, 34, 93, 71, 80, 91, 102, 79, 105];
const MAX_PICKS = 15;

const state = { model: null, picked: [], active: -1, suggestions: [] };

async function loadModel() {
  const bin = async (name, Type) => new Type(await (await fetch(`data/${name}`)).arrayBuffer());
  const [books, indptr, indices, weights, popularity] = await Promise.all([
    fetch("data/books.json").then((r) => r.json()),
    bin("ease_indptr.bin", Uint32Array),
    bin("ease_indices.bin", Uint16Array),
    bin("ease_weights.bin", Float32Array),
    bin("popularity.bin", Float32Array),
  ]);
  return { books, indptr, indices, weights, popularity };
}

function hue(text) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

// A coloured title card sits underneath; the real cover fades in on top once it has loaded.
// Tiny or broken images (Goodreads placeholders) never replace the title card.
function cover(book, cls = "") {
  const box = document.createElement("div");
  box.className = `cover ${cls}`.trim();
  box.setAttribute("aria-hidden", "true");
  const fallback = document.createElement("div");
  fallback.className = "fallback";
  fallback.style.background = `linear-gradient(160deg, hsl(${hue(book.title)} 38% 46%), hsl(${(hue(book.title) + 40) % 360} 40% 30%))`;
  fallback.textContent = shortTitle(book.title);
  box.append(fallback);
  if (book.img && !/nophoto/.test(book.img)) {
    const img = document.createElement("img");
    img.alt = "";
    img.loading = cls.includes("eager") ? "eager" : "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.onload = () => { if (img.naturalWidth > 20) img.classList.add("loaded"); else img.remove(); };
    img.onerror = () => img.remove();
    img.src = book.img;
    box.append(img);
  }
  return box;
}

const shortTitle = (t) => t.replace(/\s*\((.*)\)$/, "");
const goodreads = (b) => `https://www.goodreads.com/book/show/${b.gr}`;

function addPick(id) {
  if (state.picked.includes(id) || state.picked.length >= MAX_PICKS) return;
  state.picked.push(id);
  update();
}

function removePick(id) {
  state.picked = state.picked.filter((x) => x !== id);
  update();
}

function renderPicked() {
  const box = $("picked");
  box.replaceChildren();
  for (const id of state.picked) {
    const b = state.model.books[id];
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.append(cover(b, "small"), shortTitle(b.title));
    const x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", `Remove ${shortTitle(b.title)}`);
    x.textContent = "×";
    x.onclick = () => removePick(id);
    chip.append(x);
    box.append(chip);
  }
  $("hint").textContent = state.picked.length
    ? (state.picked.length < 3 ? "Add a couple more for sharper picks:" : "Add more any time:")
    : "Or tap a few favourites:";
}

function renderStarters() {
  const box = $("starters");
  box.replaceChildren();
  for (const id of STARTERS) {
    if (state.picked.includes(id)) continue;
    const b = state.model.books[id];
    const btn = document.createElement("button");
    btn.className = "starter";
    btn.type = "button";
    btn.title = `${shortTitle(b.title)} by ${b.author}`;
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = shortTitle(b.title);
    btn.append(cover(b), label);
    btn.onclick = () => addPick(id);
    box.append(btn);
  }
}

// The link weight from picked book i to book j in the sparse model (0 if none).
function linkWeight(i, j) {
  const { indptr, indices, weights } = state.model;
  for (let p = indptr[i]; p < indptr[i + 1]; p++) if (indices[p] === j) return weights[p];
  return 0;
}

function stars(r) {
  const full = Math.round(r * 2) / 2;
  return "★".repeat(Math.floor(full)) + (full % 1 ? "½" : "");
}

function explainFor(r, novelty) {
  const b = state.model.books;
  const parts = state.picked
    .map((i) => [i, linkWeight(i, r.id)])
    .filter(([, w]) => w !== 0)
    .sort((x, y) => y[1] - x[1]);
  const lines = parts.slice(0, 5).map(([i, w]) => `${shortTitle(b[i].title)}: ${w > 0 ? "+" : ""}${w.toFixed(3)}`);
  const likes = Math.round(state.model.popularity[r.id]);
  return `**Model score ${r.raw.toFixed(3)}**, the sum of the learned links from your picks to this book:

${lines.join("\n")}${parts.length > 5 ? `\n…and ${parts.length - 5} more` : ""}

**Popularity:** ${likes.toLocaleString()} readers liked it. With the slider at ${novelty.toFixed(2)}, the score is divided by (${likes.toLocaleString()} + 50)^${(novelty * 0.6).toFixed(2)}, giving ${r.score.toFixed(4)} for ranking.`;
}

function whyLine(r) {
  const b = state.model.books;
  const contributors = state.picked
    .map((i) => [i, linkWeight(i, r.id)])
    .filter(([, w]) => w > 0)
    .sort((x, y) => y[1] - x[1])
    .slice(0, 2)
    .map(([i]) => shortTitle(b[i].title));
  const why = document.createElement("div");
  why.className = "why";
  if (!contributors.length) return why;
  why.append("Because you liked ");
  contributors.forEach((t, k) => {
    if (k) why.append(" and ");
    const strong = document.createElement("b");
    strong.textContent = t;
    why.append(strong);
  });
  return why;
}

function titleLink(b) {
  const title = document.createElement("div");
  title.className = "title";
  const a = document.createElement("a");
  a.href = goodreads(b);
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = shortTitle(b.title);
  title.append(a);
  return title;
}

function renderResults() {
  const box = $("results");
  box.replaceChildren();
  $("controls").hidden = state.picked.length === 0;
  if (!state.picked.length) {
    box.innerHTML = `<div class="welcome"><p class="big" aria-hidden="true">📖</p><p>Your recommendations will appear here. Three books you loved is a great start.</p></div>`;
    return;
  }
  const novelty = Number($("novelty").value);
  const recs = recommend(state.model, state.picked, { n: 25, novelty, hideSeries: $("hideSeries").checked });
  const head = document.createElement("div");
  head.className = "results-head";
  const h = document.createElement("h2");
  h.textContent = "You might love";
  const sub = document.createElement("p");
  sub.className = "sub";
  sub.textContent = state.picked.length < 3 ? "Add a couple more books for sharper picks." : `Based on ${state.picked.length} books you loved.`;
  head.append(h, sub);
  box.append(head);
  if (!recs.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No strong matches yet. Try adding another book.";
    box.append(p);
    return;
  }
  const best = recs[0].score;

  const [first, ...rest] = recs;
  const fb = state.model.books[first.id];
  const top = document.createElement("article");
  top.className = "top-pick";
  const info = document.createElement("div");
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.textContent = "Top pick for you";
  badge.setAttribute("data-explain", explainFor(first, novelty));
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.innerHTML = `<span class="stars"></span> `;
  meta.querySelector(".stars").textContent = stars(fb.rating);
  meta.append(`${fb.rating.toFixed(2)} · ${fb.author}${fb.year ? ` · ${fb.year}` : ""}`);
  info.append(badge, titleLink(fb), meta, whyLine(first));
  top.append(cover(fb, "eager"), info);
  box.append(top);

  const grid = document.createElement("div");
  grid.className = "grid";
  rest.forEach((r, k) => {
    const b = state.model.books[r.id];
    const card = document.createElement("article");
    card.className = "card";
    card.style.animationDelay = `${Math.min(k, 12) * 25}ms`;
    const m = document.createElement("div");
    m.className = "meta";
    m.textContent = `${b.author} · ★ ${b.rating.toFixed(2)}`;
    const match = document.createElement("div");
    match.className = "match";
    match.setAttribute("data-explain", explainFor(r, novelty));
    const track = document.createElement("span");
    track.className = "track";
    const fill = document.createElement("span");
    fill.className = "fill";
    fill.style.width = `${Math.round(100 * Math.max(0.05, r.score / best))}%`;
    track.append(fill);
    match.append(track, `${Math.round(100 * r.score / best)}% match`);
    card.append(cover(b), titleLink(b), m, whyLine(r), match);
    grid.append(card);
  });
  box.append(grid);
}

function renderHero() {
  const stack = $("heroStack");
  stack.replaceChildren(...[12, 6, 9].map((id) => cover(state.model.books[id], "eager")));
}

function syncUrl() {
  const url = new URL(location.href);
  if (state.picked.length) url.searchParams.set("books", state.picked.map((i) => i + 1).join(","));
  else url.searchParams.delete("books");
  history.replaceState(null, "", url);
}

function update() {
  renderPicked();
  renderStarters();
  renderResults();
  syncUrl();
}

function showSuggestions() {
  const list = $("suggestions");
  list.replaceChildren();
  state.suggestions.forEach((b, i) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === state.active));
    const text = document.createElement("div");
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = `${b.author}${b.year ? `, ${b.year}` : ""}`;
    text.append(shortTitle(b.title), sub);
    li.append(cover(b, "small"), text);
    li.onmousedown = (e) => {
      e.preventDefault();
      choose(b.id);
    };
    list.append(li);
  });
  list.hidden = state.suggestions.length === 0;
}

function choose(id) {
  addPick(id);
  $("search").value = "";
  state.suggestions = [];
  state.active = -1;
  showSuggestions();
}

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), 1800);
}

async function main() {
  state.model = await loadModel();
  $("search").disabled = false;
  renderHero();
  const fromUrl = new URL(location.href).searchParams.get("books");
  if (fromUrl) {
    state.picked = fromUrl
      .split(",")
      .map((x) => Number(x) - 1)
      .filter((x) => Number.isInteger(x) && x >= 0 && x < state.model.books.length)
      .slice(0, MAX_PICKS);
  }
  update();

  const input = $("search");
  input.addEventListener("input", () => {
    state.suggestions = searchBooks(state.model.books, input.value).filter(
      (b) => !state.picked.includes(b.id)
    );
    state.active = state.suggestions.length ? 0 : -1;
    showSuggestions();
  });
  input.addEventListener("keydown", (e) => {
    if (!state.suggestions.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      state.active = (state.active + step + state.suggestions.length) % state.suggestions.length;
      showSuggestions();
    } else if (e.key === "Enter" && state.active >= 0) {
      e.preventDefault();
      choose(state.suggestions[state.active].id);
    } else if (e.key === "Escape") {
      state.suggestions = [];
      showSuggestions();
    }
  });
  input.addEventListener("blur", () => setTimeout(() => ($("suggestions").hidden = true), 100));
  $("novelty").addEventListener("input", renderResults);
  $("hideSeries").addEventListener("change", renderResults);
  $("share").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast("Link copied. Share your picks!");
    } catch {
      toast("Copy the address bar to share");
    }
  });
}

main().catch((err) => {
  $("results").textContent = "The model didn't load. Please refresh the page.";
  console.error(err);
});
