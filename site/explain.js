// "Under the hood" mode. Regular visitors never see it: it stays off unless someone flips the
// small switch in the footer, opens the page with ?how=1, or presses the "?" key.
// When it is on, every element with a data-explain attribute grows a small ⓘ button that opens a
// tooltip, and elements with the class "xp-only" become visible.

const KEY = "underTheHood";
let on = false;
let pop = null;
let openFor = null;
let hideTimer = 0;
const listeners = new Set();

export function isOn() {
  return on;
}

export function onExplainChange(fn) {
  listeners.add(fn);
}

export function setExplain(value, { persist = true } = {}) {
  on = Boolean(value);
  document.documentElement.classList.toggle("xp-on", on);
  if (persist) {
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* private mode */ }
  }
  const sw = document.querySelector(".xp-switch");
  if (sw) sw.setAttribute("aria-checked", String(on));
  if (!on) hide();
  decorate();
  for (const fn of listeners) fn(on);
}

// Add the ⓘ button to every [data-explain] element that does not have one yet.
function decorate() {
  for (const el of document.querySelectorAll("[data-explain]")) {
    if (!el.getAttribute("data-explain") || el.querySelector(":scope > .xp-dot")) continue;
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "xp-dot";
    dot.setAttribute("aria-label", "How this works");
    dot.textContent = "i";
    el.append(dot);
  }
}

function render(text) {
  // Plain text only. Blank lines split paragraphs, **double stars** make bold.
  const frag = document.createDocumentFragment();
  for (const para of String(text).split(/\n\s*\n/)) {
    const p = document.createElement("p");
    para.split(/\*\*/).forEach((part, i) => {
      if (!part) return;
      if (i % 2) {
        const b = document.createElement("strong");
        b.textContent = part;
        p.append(b);
      } else p.append(part);
    });
    frag.append(p);
  }
  return frag;
}

function show(dot) {
  clearTimeout(hideTimer);
  const host = dot.parentElement;
  const text = host?.getAttribute("data-explain");
  if (!text) return;
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "xp-pop";
    pop.setAttribute("role", "tooltip");
    pop.id = "xp-pop";
    pop.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    pop.addEventListener("mouseleave", () => scheduleHide());
    document.body.append(pop);
  }
  pop.replaceChildren(render(text));
  pop.hidden = false;
  openFor = dot;
  dot.setAttribute("aria-describedby", "xp-pop");
  const r = dot.getBoundingClientRect();
  const w = Math.min(340, window.innerWidth - 24);
  pop.style.width = `${w}px`;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12));
  pop.style.left = `${left}px`;
  const below = r.bottom + 10;
  const h = pop.offsetHeight;
  const top = below + h > window.innerHeight - 8 && r.top - h - 10 > 8 ? r.top - h - 10 : below;
  pop.style.top = `${top}px`;
}

function hide() {
  if (pop) pop.hidden = true;
  if (openFor) openFor.removeAttribute("aria-describedby");
  openFor = null;
}

function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, 180);
}

function addSwitch() {
  const footer = document.querySelector("footer");
  if (!footer || footer.querySelector(".xp-switch")) return;
  const sw = document.createElement("button");
  sw.type = "button";
  sw.className = "xp-switch";
  sw.setAttribute("role", "switch");
  sw.setAttribute("aria-checked", String(on));
  sw.title = "Show how the machine learning works";
  sw.innerHTML = '<span class="xp-track"><span class="xp-knob"></span></span><span>Under the hood</span>';
  sw.addEventListener("click", () => setExplain(!on));
  footer.append(sw);
}

function addBadge() {
  const badge = document.createElement("div");
  badge.className = "xp-badge";
  badge.innerHTML = '<span>Under the hood is on. Hover or tap the <b class="xp-dot-mini">i</b> marks.</span>';
  const off = document.createElement("button");
  off.type = "button";
  off.textContent = "Turn off";
  off.addEventListener("click", () => setExplain(false));
  badge.append(off);
  document.body.append(badge);
}

export function initExplain() {
  const param = new URLSearchParams(location.search).get("how");
  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { /* private mode */ }
  addSwitch();
  addBadge();
  setExplain(param === "1" || (param !== "0" && stored === "1"), { persist: param !== null });

  document.addEventListener("mouseover", (e) => {
    const dot = e.target.closest?.(".xp-dot");
    if (dot) show(dot);
  });
  document.addEventListener("mouseout", (e) => {
    if (e.target.closest?.(".xp-dot")) scheduleHide();
  });
  document.addEventListener("focusin", (e) => {
    if (e.target.classList?.contains("xp-dot")) show(e.target);
  });
  document.addEventListener("focusout", (e) => {
    if (e.target.classList?.contains("xp-dot")) scheduleHide();
  });
  document.addEventListener("click", (e) => {
    const dot = e.target.closest?.(".xp-dot");
    if (dot) {
      e.preventDefault();
      e.stopPropagation();
      if (openFor === dot && pop && !pop.hidden) hide();
      else show(dot);
    } else if (pop && !pop.contains(e.target)) hide();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (e.key === "?" && !typing && !e.metaKey && !e.ctrlKey) setExplain(!on);
  });
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide);
  new MutationObserver(() => { if (on) decorate(); }).observe(document.body, { childList: true, subtree: true });
}
