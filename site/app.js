import { recommend, searchBooks } from "./recommender.js";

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

function cover(book, cls = "") {
  const fallback = document.createElement("div");
  fallback.className = `cover-fallback ${cls}`.trim();
  fallback.style.background = `hsl(${hue(book.title)} 35% 42%)`;
  fallback.textContent = book.title.replace(/\s*\(.*\)$/, "");
  if (!book.img) return fallback;
  const img = document.createElement("img");
  img.src = book.img;
  img.alt = "";
  img.loading = "lazy";
  if (cls) img.className = cls;
  img.referrerPolicy = "no-referrer";
  img.onerror = () => img.replaceWith(fallback);
  return img;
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
    chip.append(cover(b, "mini"), shortTitle(b.title));
    const x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", `Remove ${shortTitle(b.title)}`);
    x.textContent = "×";
    x.onclick = () => removePick(id);
    chip.append(x);
    box.append(chip);
  }
  $("hint").textContent = state.picked.length
    ? "Add a few more for sharper picks:"
    : "Or start from a few favourites:";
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
    label.textContent = shortTitle(b.title);
    btn.append(cover(b), label);
    btn.onclick = () => addPick(id);
    box.append(btn);
  }
}

function renderResults() {
  const box = $("results");
  box.replaceChildren();
  $("controls").hidden = state.picked.length === 0;
  if (!state.picked.length) return;
  const recs = recommend(state.model, state.picked, {
    n: 24,
    novelty: Number($("novelty").value),
    hideSeries: $("hideSeries").checked,
  });
  const h = document.createElement("h2");
  h.textContent = "You might love";
  box.append(h);
  if (!recs.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No strong matches yet. Try adding another book.";
    box.append(p);
    return;
  }
  const grid = document.createElement("div");
  grid.className = "grid";
  for (const r of recs) {
    const b = state.model.books[r.id];
    const card = document.createElement("article");
    card.className = "card";
    const title = document.createElement("div");
    title.className = "title";
    const a = document.createElement("a");
    a.href = goodreads(b);
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = shortTitle(b.title);
    title.append(a);
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${b.author}${b.year ? ` · ${b.year}` : ""} · ★ ${b.rating.toFixed(2)}`;
    card.append(cover(b), title, meta);
    if (r.because >= 0) {
      const why = document.createElement("div");
      why.className = "why";
      why.textContent = `Because you liked ${shortTitle(state.model.books[r.because].title)}`;
      card.append(why);
    }
    grid.append(card);
  }
  box.append(grid);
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
    li.append(cover(b, "mini"), text);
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
  $("results").textContent = "Loading the model…";
  state.model = await loadModel();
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
      toast("Link copied");
    } catch {
      toast("Copy the address bar to share");
    }
  });
}

main().catch((err) => {
  $("results").textContent = "The model didn't load. Please refresh the page.";
  console.error(err);
});
