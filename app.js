// Tresor-Seite: öffentliche Hülle ohne Daten. Alles Inhaltliche kommt erst nach dem Schlüssel von GitHub.
import { starte as polarlicht } from "./polarlicht.js?v=202612141816";
const ORG = "NoRey-Archiv";
const VAULT = "obsidian-vault";
const KATALOG = { repo: "tresor", pfad: "daten/katalog.json" };
const API = "https://api.github.com";
const ruhig = matchMedia("(prefers-reduced-motion: reduce)");
const FARBEN = { apps: "#5ab0ff", packs: "#3ddc97", shader: "#ffa45c", plugins: "#a48bff", mods: "#f7c948", spiele: "#ff6b81", server: "#4fd1c5", sonstiges: "#9a9aa6" };
const fk = (b) => (FARBEN[b] ? b : "sonstiges");
const bereichIkon = (b) => `<svg aria-hidden="true"><use href="#b-${FARBEN[b] ? b : "sonstiges"}"/></svg>`;
const appIcon = (b, gross = false) => `<span class="app-icon${gross ? " gross" : ""}" data-f="${fk(b)}">${bereichIkon(b)}</span>`;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const warte = (ms) => new Promise((r) => setTimeout(r, ruhig.matches ? 0 : ms));

// Geht im Archiv etwas schief, steht eine Meldung da statt einer leeren Seite
function stoerung(text) {
  if ($(".stoerung")) return;
  const box = document.createElement("div");
  box.className = "stoerung"; box.setAttribute("role", "alert");
  box.innerHTML = `<b>Hier ist etwas schiefgelaufen.</b>Lade die Seite neu. Bleibt es, mach ein Bildschirmfoto von dieser Meldung.<br><code>${esc(text)}</code>`;
  document.body.append(box);
}
const harmlos = (t) => /ResizeObserver loop|AbortError|aborted|Transition|InvalidStateError/i.test(t);
addEventListener("error", (e) => { const t = e.message || "Unbekannter Fehler"; if (!harmlos(t)) stoerung(t); });
addEventListener("unhandledrejection", (e) => { const t = String(e.reason?.message || e.reason); if (!harmlos(t) && !["AbortError", "InvalidStateError"].includes(e.reason?.name)) stoerung(t); });

const zustand = {
  schluessel: null, nutzer: null, katalog: null, repos: [], nachName: new Map(),
  vaultBaum: null, vaultNotizen: [], geladen: new Set(), notizCache: new Map(), readmeCache: new Map(), inhaltCache: new Map(),
};

/* ------------------------------------------------------------------ GitHub */
class ApiFehler extends Error { constructor(status, text) { super(text); this.status = status; } }

async function api(pfad, { roh = false, signal } = {}) {
  const r = await fetch(pfad.startsWith("http") ? pfad : API + pfad, {
    headers: {
      Authorization: `Bearer ${zustand.schluessel}`,
      Accept: roh ? "application/vnd.github.raw" : "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal,
  });
  if (!r.ok) throw new ApiFehler(r.status, await r.text().catch(() => ""));
  return roh ? r.text() : r.json();
}

async function graphql(query, variables = {}) {
  const r = await fetch(API + "/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${zustand.schluessel}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!r.ok) throw new ApiFehler(r.status, await r.text().catch(() => ""));
  const j = await r.json();
  if (j.errors?.length && !j.data) throw new ApiFehler(200, j.errors.map((e) => e.message).join("; "));
  return j.data;
}

const REPO_ABFRAGE = `query($org:String!,$nach:String){ organization(login:$org){ repositories(first:100, after:$nach, orderBy:{field:PUSHED_AT,direction:DESC}){
  pageInfo{ hasNextPage endCursor }
  nodes{ name description pushedAt diskUsage url
    defaultBranchRef{ name target{ ... on Commit{ committedDate history{ totalCount } } } }
    releases(first:10, orderBy:{field:CREATED_AT,direction:DESC}){ totalCount nodes{ tagName name createdAt url
      releaseAssets(first:60){ nodes{ name size downloadCount downloadUrl } } } }
  } } } }`;

async function ladeRepos() {
  const alle = [];
  let nach = null;
  do {
    const d = await graphql(REPO_ABFRAGE, { org: ORG, nach });
    if (!d.organization) throw new ApiFehler(404, "Organisation nicht sichtbar");
    const r = d.organization.repositories;
    alle.push(...r.nodes);
    nach = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
  } while (nach);
  return alle;
}

/* ------------------------------------------------------------------ Format */
const zahl = new Intl.NumberFormat("de-DE");
function groesse(b) {
  if (b < 1024) return `${b} B`;
  const e = ["KB", "MB", "GB"]; let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < e.length - 1);
  return `${b.toLocaleString("de-DE", { maximumFractionDigits: b < 10 ? 1 : 0 })} ${e[i]}`;
}
function datum(iso, mitZeit = false) {
  const d = new Date(iso);
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric", ...(mitZeit ? { hour: "2-digit", minute: "2-digit" } : {}) });
}
function vorZeit(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  const rtf = new Intl.RelativeTimeFormat("de", { numeric: "auto" });
  if (s < 3600) return rtf.format(-Math.max(1, Math.round(s / 60)), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  if (s < 86400 * 30) return rtf.format(-Math.round(s / 86400), "day");
  return datum(iso);
}
function dateiArt(name) {
  const e = name.split(".").pop().toLowerCase();
  return ({ exe: "EXE", jar: "JAR", zip: "ZIP", apk: "APK", png: "PNG", schem: "SCHEM", gpg: "GPG", "7z": "7Z" })[e] || e.slice(0, 4).toUpperCase();
}
/* ------------------------------------------------------------------ Bilder (aus dem privaten Repo, erst nach dem Schlüssel) */
const bildCache = new Map();
function bildUrl(pfad) {
  if (!bildCache.has(pfad)) {
    const url = `${API}/repos/${ORG}/${KATALOG.repo}/contents/${pfad.split("/").map(encodeURIComponent).join("/")}`;
    bildCache.set(pfad, fetch(url, { headers: { Authorization: `Bearer ${zustand.schluessel}`, Accept: "application/vnd.github.raw" } })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then((b) => URL.createObjectURL(b)).catch(() => null));
  }
  return bildCache.get(pfad);
}
/* Videos: wie Bilder erst nach dem Schlüssel aus dem privaten Repo, als Blob mit Videotyp (Safari braucht ihn) */
const videoCache = new Map();
function videoUrl(pfad) {
  if (!videoCache.has(pfad)) {
    const url = `${API}/repos/${ORG}/${KATALOG.repo}/contents/${pfad.split("/").map(encodeURIComponent).join("/")}`;
    videoCache.set(pfad, fetch(url, { headers: { Authorization: `Bearer ${zustand.schluessel}`, Accept: "application/vnd.github.raw" } })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then((b) => URL.createObjectURL(new Blob([b], { type: "video/mp4" }))).catch(() => { videoCache.delete(pfad); return null; }));
  }
  return videoCache.get(pfad);
}
async function videoStart(knopf) {
  const v = zustand.videos?.[+knopf.dataset.video];
  const buehne = knopf.closest(".video-buehne");
  if (!v || buehne.classList.contains("laedt")) return;
  buehne.classList.add("laedt");
  const url = await videoUrl(v.datei);
  buehne.classList.remove("laedt");
  if (!url) { buehne.classList.add("fehler"); return; }
  $$("video", schublade).forEach((x) => x.pause());
  const film = document.createElement("video");
  film.className = "video-film";
  film.controls = true; film.playsInline = true; film.setAttribute("playsinline", "");
  film.src = url;
  buehne.append(film);
  buehne.classList.add("spielt");
  knopf.remove();
  film.play().catch(() => {});
}

async function fuelleBild(img) {
  const url = await bildUrl(img.dataset.bild);
  if (!url) { img.closest(".bild-rahmen")?.classList.add("ohne"); return; }
  img.addEventListener("load", () => img.classList.add("da"), { once: true });
  img.src = url;
}
const bildBeob = "IntersectionObserver" in window
  ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { bildBeob.unobserve(e.target); fuelleBild(e.target); } }), { rootMargin: "400px" })
  : null;
function bilderLaden(wurzel) { $$("img[data-bild]:not([src])", wurzel).forEach((img) => (bildBeob ? bildBeob.observe(img) : fuelleBild(img))); }
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && bilderLaden(n))))
  .observe(document.body, { childList: true, subtree: true });
const bildTag = (pfad, alt = "") => `<img data-bild="${esc(pfad)}" alt="${esc(alt)}" decoding="async" draggable="false">`;
function projektIcon(name, gross = false) {
  const k = zustand.katalog?.projekte?.[name] || {};
  const b = k.bereich || "sonstiges";
  return k.logo ? `<span class="app-icon logo${gross ? " gross" : ""}" data-f="${fk(b)}">${bildTag(k.logo)}</span>` : appIcon(b, gross);
}

function ikon(id, klasse = "ikon") { return `<svg class="${klasse}" aria-hidden="true"><use href="#i-${id}"/></svg>`; }

/* ------------------------------------------------------------------ Schloss */
const schloss = $("#schloss");
const form = $("#schluessel-form");
const eingabe = $("#schluessel");
const fehlerText = $("#schluessel-fehler");
const knopfOeffnen = $("#oeffnen");

function schlossPruefen(an) { schloss.classList.toggle("pruefen", an); }

function zeigeFehler(text) {
  fehlerText.textContent = text; fehlerText.hidden = false;
  $(".feld").classList.add("fehler");
  schloss.classList.remove("wackeln"); void schloss.offsetWidth; schloss.classList.add("wackeln");
}
function fehlerWeg() { fehlerText.hidden = true; $(".feld").classList.remove("fehler"); }

function fehlerFuerStatus(e) {
  if (e instanceof TypeError) return "GitHub ist gerade nicht erreichbar. Prüf die Internetverbindung und versuch es noch einmal.";
  if (e.status === 401) return "Dieser Schlüssel ist ungültig oder abgelaufen. Leg bei GitHub einen neuen an.";
  if (e.status === 403) return "Der Schlüssel darf zu wenig. Er braucht für NoRey-Archiv „Contents: Read-only“.";
  if (e.status === 404) return "Mit diesem Schlüssel ist das Archiv nicht sichtbar. Prüf, ob bei „Resource owner“ NoRey-Archiv gewählt ist.";
  return "Das Öffnen hat nicht geklappt. Versuch es gleich noch einmal.";
}

async function oeffnen(schluessel, { gemerkt = false } = {}) {
  zustand.schluessel = schluessel;
  schlossPruefen(true);
  knopfOeffnen.disabled = true; knopfOeffnen.classList.add("laedt");
  $(".knopf-text", knopfOeffnen).textContent = "Wird geprüft";
  try {
    const [nutzer, repos] = await Promise.all([api("/user"), ladeRepos()]);
    zustand.nutzer = nutzer;
    zustand.repos = repos;
    zustand.nachName = new Map(repos.map((r) => [r.name, r]));
    zustand.katalog = await api(`/repos/${ORG}/${KATALOG.repo}/contents/${KATALOG.pfad}`, { roh: true })
      .then((t) => JSON.parse(t)).catch(() => ({ bereiche: [], projekte: {} }));
    if (!gemerkt) {
      sessionStorage.setItem("archiv-schluessel", schluessel);
      if ($("#merken").checked) localStorage.setItem("archiv-schluessel", schluessel);
    }
    await tuerAuf();
  } catch (e) {
    if (schloss.hidden) { stoerung(String(e?.message || e)); return; } // Tresor war schon offen
    zustand.schluessel = null;
    sessionStorage.removeItem("archiv-schluessel");
    if (gemerkt && e.status === 401) localStorage.removeItem("archiv-schluessel");
    schlossPruefen(false);
    zeigeFehler(fehlerFuerStatus(e));
    eingabe.focus();
  } finally {
    knopfOeffnen.disabled = false; knopfOeffnen.classList.remove("laedt");
    $(".knopf-text", knopfOeffnen).textContent = "Öffnen";
  }
}

async function tuerAuf() {
  schlossPruefen(false);
  schloss.classList.add("offen");
  await warte(750);
  if (!ruhig.matches) {
    const ende = schloss.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(1.04)" }],
      { duration: 450, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).finished
      .then(() => {}, () => {}); // nie ewig warten (z. B. Tab im Hintergrund)
    await Promise.race([ende, new Promise((r) => setTimeout(r, 700))]);
  }
  schloss.hidden = true;
  leinwand?.dispatchEvent(new Event("stopp"));
  document.body.classList.add("im-archiv");
  scrollTo(0, 0);
  const archiv = $("#archiv");
  archiv.hidden = false;
  archiv.classList.add("erscheinen");
  route();
  zaehleHoch();
  setTimeout(() => archiv.classList.remove("erscheinen"), 2000);
}

function abschliessen() {
  sessionStorage.removeItem("archiv-schluessel");
  localStorage.removeItem("archiv-schluessel");
  location.hash = "";
  location.reload();
}

/* ------------------------------------------------------------------ Archiv: Rahmen */
function grussSetzen() {
  const h = new Date().getHours();
  const tag = h < 5 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 17 ? "Guten Tag" : h < 22 ? "Guten Abend" : "Gute Nacht";
  const name = zustand.katalog?.namen?.[zustand.nutzer?.login] || zustand.nutzer?.name || zustand.nutzer?.login || "";
  $("#gruss").innerHTML = name ? `${tag}, <span class="verlauf-text">${esc(name)}</span>` : esc(tag);
  $("#gruss-datum").textContent = `NoRey Archiv · ${new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}`;
  const neu = zustand.repos[0];
  $("#gruss-unter").textContent = neu ? `Zuletzt gesichert ${vorZeit(neu.pushedAt)}: ${infoVon(neu).titel}.` : "Das Archiv ist leer.";
}

function infoVon(repo) {
  const k = zustand.katalog?.projekte?.[repo.name] || {};
  return { titel: k.titel || repo.name, bereich: k.bereich || "sonstiges", satz: k.satz || repo.description || "", gross: !!k.gross,
    logo: k.logo || "", cover: k.bild || "", galerie: k.galerie || [], format: k.format || 0, videos: k.videos || [] };
}
function bereichName(id) { return zustand.katalog?.bereiche?.find((b) => b.id === id)?.name || "Sonstiges"; }
function dateienVon(repo) {
  return (repo.releases?.nodes || []).flatMap((rel) => rel.releaseAssets.nodes.map((a) => ({ ...a, tag: rel.tagName, datum: rel.createdAt, repo: repo.name })));
}

let zaehlerDaten = null;
function zaehleHoch() {
  $$("[data-zahl]").forEach((el) => {
    const ziel = +el.dataset.zahl;
    if (ruhig.matches || ziel < 2) { el.textContent = el.dataset.text || zahl.format(ziel); return; }
    const start = performance.now(), dauer = 1100;
    const schritt = (t) => {
      const p = Math.min(1, (t - start) / dauer), e = 1 - Math.pow(1 - p, 3);
      el.textContent = p < 1 ? zahl.format(Math.round(ziel * e)) : (el.dataset.text || zahl.format(ziel));
      if (p < 1) requestAnimationFrame(schritt);
    };
    requestAnimationFrame(schritt);
  });
}

/* ------------------------------------------------------------------ Routen */
function route() {
  const teile = decodeURIComponent(location.hash.replace(/^#\/?/, "")).split("/").filter(Boolean);
  const [erste, ...rest] = teile;
  const ziel = erste === "downloads" ? "downloads" : erste === "vault" ? "vault" : erste === "hilfe" ? "hilfe" : "projekte";
  $$(".nav-link[data-ziel]").forEach((a) => a.dataset.ziel === ziel ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  grussSetzen();

  const zeichne = () => {
    if (ziel === "downloads") zeigeDownloads(rest[0]);
    else if (ziel === "vault") zeigeVault(rest.join("/"));
    else if (ziel === "hilfe") zeigeHilfe();
    else zeigeProjekte(erste === "bereich" ? rest[0] : null);
  };
  const wechsel = ansichtVorher !== ziel + (erste === "bereich" ? rest[0] : "");
  const ersterAufruf = !ansichtVorher;
  ansichtVorher = ziel + (erste === "bereich" ? rest[0] : "");
  // Neue Ansicht beginnt oben (wie ein Seitenwechsel), Bereichswahl bleibt bei den Projekten stehen
  if (wechsel && !ersterAufruf && erste !== "projekt" && erste !== "bereich" && ziel !== "projekte") scrollTo({ top: 0 });
  if (erste !== "projekt" && wechsel && document.startViewTransition && !ruhig.matches && !$("#archiv").classList.contains("erscheinen")) {
    document.startViewTransition(zeichne);
  } else if (erste !== "projekt" || !$(".faecher")) {
    zeichne();
  }
  if (erste === "projekt" && rest[0]) zeigeProjekt(rest[0]); else schubladeZu(false);
}
let ansichtVorher = "";

/* ------------------------------------------------------------------ Projekte */
function zeigeProjekte(bereich) {
  const k = zustand.katalog;
  const repos = zustand.repos.filter((r) => r.name !== VAULT);
  const anzahl = (id) => repos.filter((r) => infoVon(r).bereich === id).length;
  const alleDateien = repos.flatMap(dateienVon);
  const commits = repos.reduce((s, r) => s + (r.defaultBranchRef?.target?.history?.totalCount || 0), 0);
  const groesseGesamt = repos.reduce((s, r) => s + (r.diskUsage || 0) * 1024, 0) + alleDateien.reduce((s, a) => s + a.size, 0);

  const bereiche = (k?.bereiche || []).filter((b) => anzahl(b.id));
  const sichtbar = bereich ? bereiche.filter((b) => b.id === bereich) : bereiche;
  const ohneKatalog = repos.filter((r) => !bereiche.some((b) => b.id === infoVon(r).bereich));
  const neueDateien = [...alleDateien].sort((a, b) => new Date(b.datum) - new Date(a.datum)).slice(0, 5);

  let html = "";
  if (!bereich) html += `
  <dl class="zahlenreihe" aria-label="Archiv auf einen Blick">
    <div><dt class="nur-sr">Projekte</dt><dd><b data-zahl="${repos.length}">${repos.length}</b><span class="mono" aria-hidden="true">Projekte</span></dd></div>
    <div><dt class="nur-sr">Fertige Dateien</dt><dd><b data-zahl="${alleDateien.length}">${alleDateien.length}</b><span class="mono" aria-hidden="true">Fertige Dateien</span></dd></div>
    <div><dt class="nur-sr">Sicherungsstände</dt><dd><b data-zahl="${commits}">${zahl.format(commits)}</b><span class="mono" aria-hidden="true">Sicherungsstände</span></dd></div>
    <div><dt class="nur-sr">Gesichert</dt><dd><b>${groesse(groesseGesamt)}</b><span class="mono" aria-hidden="true">Gesichert</span></dd></div>
  </dl>`;
  if (!bereich) html += highlightsHtml(repos);
  if (!bereich) html += `
  <section class="uebersicht" aria-label="Zuletzt gesichert und neueste Dateien">
    <div class="glas verlauf"><h2>Zuletzt gesichert</h2>
      ${repos.slice(0, 5).map((r) => { const i = infoVon(r); return `<a class="zeile" href="#/projekt/${encodeURIComponent(r.name)}">${projektIcon(r.name)}<span class="zeile-text"><b>${esc(i.titel)}</b><small>${esc(bereichName(i.bereich))}</small></span><time datetime="${r.pushedAt}">${vorZeit(r.pushedAt)}</time><svg aria-hidden="true"><use href="#i-weiter"/></svg></a>`; }).join("")}
    </div>
    <div class="glas neu-dateien"><h2>Neueste Dateien <a href="#/downloads">Alle ansehen</a></h2>
      ${neueDateien.length ? neueDateien.map((a) => { const i = infoVon(zustand.nachName.get(a.repo)); return `<a class="zeile" href="#/projekt/${encodeURIComponent(a.repo)}">${projektIcon(a.repo)}<span class="zeile-text"><b>${esc(a.name)}</b><small>${esc(i.titel)}</small></span><span class="rechts">${groesse(a.size)}</span><svg aria-hidden="true"><use href="#i-weiter"/></svg></a>`; }).join("") : `<p class="leer">Noch keine fertigen Dateien.</p>`}
    </div>
  </section>`;

  html += `
  <div class="abschnitt-kopf"><div><p class="mono mono-akzent">Projekte</p><h2>${bereich ? esc(bereichName(bereich)) : "Alle Projekte"}</h2><p>Ein Klick öffnet Quellcode, Dateien und Beschreibung.</p></div></div>
  <nav class="wahl" aria-label="Bereiche">
    <a href="#/" ${!bereich ? 'aria-current="true"' : ""}>Alle <small>${repos.length}</small></a>
    ${bereiche.map((b) => `<a href="#/bereich/${b.id}" data-f="${fk(b.id)}" ${bereich === b.id ? 'aria-current="true"' : ""}><i></i>${esc(b.name)} <small>${anzahl(b.id)}</small></a>`).join("")}
  </nav>`;

  let i = 0;
  for (const b of sichtbar) {
    const liste = repos.filter((r) => infoVon(r).bereich === b.id)
      .sort((x, y) => (infoVon(y).gross - infoVon(x).gross) || (new Date(y.pushedAt) - new Date(x.pushedAt)));
    html += `<section aria-labelledby="b-${b.id}"><div class="bereich-kopf">${appIcon(b.id)}<div><h3 id="b-${b.id}">${esc(b.name)} <span class="bereich-zahl">${liste.length}</span></h3><p>${esc(b.satz || "")}</p></div></div>
      <div class="faecher">${liste.map((r) => fachHtml(r, i++)).join("")}</div></section>`;
  }
  if (!bereich && ohneKatalog.length) {
    html += `<section><div class="bereich-kopf">${appIcon("sonstiges")}<div><h3>Ohne Bereich</h3><p>Neue Projekte, die noch nicht im Katalog stehen.</p></div></div>
      <div class="faecher">${ohneKatalog.map((r) => fachHtml(r, i++)).join("")}</div></section>`;
  }
  if (!repos.length) html += `<p class="leer">Hier liegt noch nichts. Sobald Projekte im Tresor sind, erscheinen sie hier.</p>`;
  $("#ansicht").innerHTML = html;
  $$(".fach").forEach((el) => el.style.setProperty("--i", Math.min(+el.dataset.i, 24)));
  if (!$("#archiv").classList.contains("erscheinen")) zaehleHoch();
  sliderStart();
}

/* ------------------------------------------------------------------ Highlights (großer Slider) */
let sliderTakt = 0, sliderNr = 0;
function highlightsHtml(repos) {
  const wunsch = zustand.katalog?.highlights || [];
  let liste = wunsch.map((n) => zustand.nachName.get(n)).filter((r) => r && infoVon(r).cover);
  if (!liste.length) liste = repos.filter((r) => { const i = infoVon(r); return i.cover && i.format >= 1.2 && i.format <= 2.4; })
    .sort((a, b) => infoVon(b).gross - infoVon(a).gross).slice(0, 6);
  if (!liste.length) return "";
  sliderNr = 0;
  return `<section class="highlights" aria-roledescription="Karussell" aria-label="Highlights">
    ${liste.map((r, n) => {
      const i = infoVon(r), datei = dateienVon(r)[0];
      return `<article class="slide${n === 0 ? " aktiv" : ""}" data-f="${fk(i.bereich)}" aria-roledescription="Folie" aria-label="${n + 1} von ${liste.length}: ${esc(i.titel)}" ${n ? 'aria-hidden="true"' : ""}>
        <div class="slide-bild bild-rahmen${i.format > 2.4 || i.format < 1.1 ? " eng" : ""}">${bildTag(i.cover)}</div>
        <div class="slide-text">
          <span class="slide-marke">${projektIcon(r.name)}<span>${esc(bereichName(i.bereich))}</span></span>
          <h2>${esc(i.titel)}</h2>
          <p>${esc(i.satz)}</p>
          <div class="aktionen">
            <a class="knopf knopf-haupt" href="#/projekt/${encodeURIComponent(r.name)}" ${n ? 'tabindex="-1"' : ""}>Ansehen</a>
            ${datei ? `<button class="knopf knopf-glas" type="button" data-laden data-repo="${esc(r.name)}" data-tag="${esc(datei.tag)}" data-name="${esc(datei.name)}" data-url="${esc(datei.downloadUrl)}" data-groesse="${datei.size}" ${n ? 'tabindex="-1"' : ""}>${ikon("pfeil-runter")}Herunterladen <small>${groesse(datei.size)}</small></button>` : ""}
          </div>
        </div>
      </article>`;
    }).join("")}
    ${liste.length > 1 ? `<div class="slide-steuer">
      <button class="slide-pfeil" type="button" data-slide="-1" aria-label="Vorheriges Highlight"><svg aria-hidden="true"><use href="#i-weiter"/></svg></button>
      <div class="slide-punkte">${liste.map((r, n) => `<button type="button" data-punkt="${n}" aria-label="Highlight ${n + 1}" ${n === 0 ? 'aria-current="true"' : ""}><i></i></button>`).join("")}</div>
      <button class="slide-pfeil" type="button" data-slide="1" aria-label="Nächstes Highlight"><svg aria-hidden="true"><use href="#i-weiter"/></svg></button>
    </div>` : ""}
  </section>`;
}
function sliderZeige(nr) {
  const slides = $$(".highlights .slide");
  if (!slides.length) return;
  sliderNr = (nr + slides.length) % slides.length;
  slides.forEach((s, n) => {
    const an = n === sliderNr;
    s.classList.toggle("aktiv", an);
    an ? s.removeAttribute("aria-hidden") : s.setAttribute("aria-hidden", "true");
    $$("a, button", s).forEach((b) => (an ? b.removeAttribute("tabindex") : b.setAttribute("tabindex", "-1")));
  });
  $$(".slide-punkte button").forEach((b, n) => (n === sliderNr ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
}
function sliderStart() {
  clearInterval(sliderTakt);
  const h = $(".highlights");
  if (!h || ruhig.matches || $$(".slide", h).length < 2) return;
  let pause = false;
  h.addEventListener("pointerenter", () => (pause = true));
  h.addEventListener("pointerleave", () => (pause = false));
  h.addEventListener("focusin", () => (pause = true));
  h.addEventListener("focusout", () => (pause = false));
  sliderTakt = setInterval(() => { if (!pause && !document.hidden && h.isConnected) sliderZeige(sliderNr + 1); }, 7000);
  // Wischen am Handy
  let x0 = null;
  h.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
  h.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) sliderZeige(sliderNr + (dx < 0 ? 1 : -1)); x0 = null; });
}

// Nur ein Logo vorhanden: Logo groß, dahinter dasselbe Bild verschwommen
function logoBild(klasse, info, tag = "span") {
  return `<${tag} class="${klasse} bild-rahmen logo-buehne" data-f="${fk(info.bereich)}">${bildTag(info.logo)}${bildTag(info.logo, info.titel)}</${tag}>`;
}

// Titelbild für Projekte ohne eigene Bilder: Monogramm, Licht je Projekt leicht anders
function erzeugtesBild(klasse, info, name, tag = "span") {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const buchstaben = info.titel.replace(/[^A-Za-zÄÖÜäöü0-9 ]/g, "").split(/\s+/).filter(Boolean);
  const mono = (buchstaben.length > 1 && !/^\d/.test(buchstaben[1]) ? buchstaben[0][0] + buchstaben[1][0] : (buchstaben[0] || "?").slice(0, 2)).toUpperCase();
  return `<${tag} class="${klasse} erzeugt" data-f="${fk(info.bereich)}" data-licht="${h % 4}" aria-hidden="true">${bereichIkon(info.bereich)}<b>${esc(mono)}</b></${tag}>`;
}

function fachHtml(r, i) {
  const info = infoVon(r);
  const dateien = dateienVon(r).length;
  const bild = info.cover ? `<span class="fach-bild bild-rahmen${info.format > 2.4 || info.format < 1.1 ? " eng" : ""}">${bildTag(info.cover)}</span>`
    : info.logo ? logoBild("fach-bild", info)
    : erzeugtesBild("fach-bild", info, r.name);
  return `<a class="glas fach${info.gross ? " fach-gross" : ""} mit-bild" href="#/projekt/${encodeURIComponent(r.name)}" data-i="${i}" data-f="${fk(info.bereich)}">
    ${bild}
    <span class="fach-koerper">
      <span class="fach-oben">${projektIcon(r.name)}<span class="fach-pfeil" aria-hidden="true"><svg><use href="#i-weiter"/></svg></span></span>
      <h4>${esc(info.titel)}</h4>
      <p>${esc(info.satz)}</p>
      <span class="fach-fuss">
        <span class="marke-klein${dateien ? " hat" : ""}">${ikon("pfeil-runter", "")}${dateien ? `${dateien} ${dateien === 1 ? "Datei" : "Dateien"}` : "Nur Quellcode"}</span>
        <span class="marke-klein">${ikon("uhr", "")}${vorZeit(r.pushedAt)}</span>
      </span>
    </span>
  </a>`;
}

// Messinglicht folgt dem Zeiger (ein rAF pro Frame)
let lichtZiel = null, lichtX = 0, lichtY = 0, lichtFrame = 0;
document.addEventListener("pointermove", (e) => {
  const el = e.target.closest?.(".fach, .knopf");
  if (!el) return;
  lichtZiel = el; lichtX = e.clientX; lichtY = e.clientY;
  if (!lichtFrame) lichtFrame = requestAnimationFrame(() => {
    lichtFrame = 0;
    const r = lichtZiel.getBoundingClientRect();
    const x = `${lichtX - r.left}px`, y = `${lichtY - r.top}px`;
    if (lichtZiel.classList.contains("knopf")) { lichtZiel.style.setProperty("--hx", x); lichtZiel.style.setProperty("--hy", y); }
    else { lichtZiel.style.setProperty("--mx", x); lichtZiel.style.setProperty("--my", y); }
  });
}, { passive: true });

/* ------------------------------------------------------------------ Projekt-Schublade */
const schublade = $("#schublade");
let schubladeVorher = null;

function zeigeProjekt(name) {
  const r = zustand.nachName.get(name);
  if (!r) { schubladeZu(false); return; }
  const info = infoVon(r);
  const commit = r.defaultBranchRef?.target;
  const releases = r.releases?.nodes || [];
  const bilder = [info.cover, ...info.galerie].filter(Boolean);
  $("#schublade-inhalt").innerHTML = `
    ${!info.cover && info.logo ? logoBild("projekt-titelbild", info, "div") : info.cover ? `<div class="projekt-titelbild bild-rahmen${info.format > 2.4 || info.format < 1.1 ? " eng" : ""}" data-f="${fk(info.bereich)}">${bildTag(info.cover, info.titel)}</div>` : erzeugtesBild("projekt-titelbild", info, r.name, "div")}
    <header class="projekt-kopf">
      ${projektIcon(r.name, true)}
      <div><h2 id="schublade-titel">${esc(info.titel)}</h2><small>${esc(bereichName(info.bereich))}</small></div>
    </header>
    <p class="projekt-satz">${esc(info.satz)}</p>
    <div class="projekt-zahlen">
      <div><b>${zahl.format(commit?.history?.totalCount || 0)}</b><span>Sicherungsstände</span></div>
      <div><b>${groesse((r.diskUsage || 0) * 1024)}</b><span>Quellcode</span></div>
      <div><b>${commit ? datum(commit.committedDate) : "–"}</b><span>zuletzt gesichert</span></div>
    </div>
    <div class="aktionen">
      ${commit ? `<button class="knopf knopf-haupt knopf-klein" type="button" data-quellcode="${esc(r.name)}">${ikon("code")}Quellcode herunterladen</button>` : ""}
      <a class="knopf knopf-glas knopf-klein" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${ikon("extern")}Auf GitHub ansehen</a>
    </div>
    ${info.videos.length ? `<h3 class="abschnitt-titel">Videos</h3>
    <div class="videos">${info.videos.map((v, n) => `<figure class="video-karte">
      <div class="video-buehne bild-rahmen" data-format="${+v.format || 0.5625}">${bildTag(v.poster, v.titel)}
        <button class="video-start" type="button" data-video="${n}" aria-label="${esc(v.titel)} abspielen"><span class="video-knopf"><svg aria-hidden="true"><use href="#i-play"/></svg></span></button>
      </div>
      <figcaption><b>${esc(v.titel)}</b><span>${Math.floor(v.dauer / 60)}:${String(Math.round(v.dauer % 60)).padStart(2, "0")}</span></figcaption>
    </figure>`).join("")}</div>` : ""}
    ${releases.length ? `<h3 class="abschnitt-titel">Fertige Dateien</h3>` + releases.map((rel) => `
      <div class="ausgabe">
        <div class="ausgabe-kopf"><b>${esc(rel.name || rel.tagName)}</b><time datetime="${rel.createdAt}">${datum(rel.createdAt)}</time></div>
        ${rel.releaseAssets.nodes.map((a) => dateiKnopf({ ...a, tag: rel.tagName, repo: r.name })).join("")}
      </div>`).join("") : ""}
    ${bilder.length ? `<h3 class="abschnitt-titel">Bilder</h3>
    <div class="galerie">${bilder.map((b, n) => `<button class="galerie-bild bild-rahmen" type="button" data-gross="${n}" aria-label="Bild ${n + 1} groß ansehen">${bildTag(b)}</button>`).join("")}</div>` : ""}
    <h3 class="abschnitt-titel">Inhalt</h3>
    <div id="projekt-inhalt"><div class="skelett"></div></div>
    <div id="projekt-readme"></div>`;
  zustand.galerie = bilder;
  zustand.videos = info.videos;
  // Seitenverhältnis per Skript (die CSP verbietet style-Attribute im HTML)
  $$(".video-buehne[data-format]", schublade).forEach((el) => { el.style.aspectRatio = el.dataset.format; });
  schubladeAuf();
  ladeProjektInhalt(r);
}

async function ladeProjektInhalt(r) {
  const ziel = $("#projekt-inhalt"), readmeZiel = $("#projekt-readme");
  try {
    let eintraege = zustand.inhaltCache.get(r.name);
    if (!eintraege) { eintraege = await api(`/repos/${ORG}/${r.name}/contents/`); zustand.inhaltCache.set(r.name, eintraege); }
    if (!ziel.isConnected) return;
    eintraege.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "de") : a.type === "dir" ? -1 : 1));
    ziel.innerHTML = `<ul class="dateibaum">${eintraege.map((e) => `<li class="${e.type === "dir" ? "ordner" : ""}">${ikon(e.type === "dir" ? "ordner" : "notiz", "")}<span title="${esc(e.name)}">${esc(e.name)}</span></li>`).join("")}</ul>`;
    const readme = eintraege.find((e) => /^readme(\.md)?$/i.test(e.name));
    if (readme) {
      let text = zustand.readmeCache.get(r.name);
      if (text == null) { text = await api(`/repos/${ORG}/${r.name}/contents/${encodeURIComponent(readme.name)}`, { roh: true }); zustand.readmeCache.set(r.name, text); }
      if (readmeZiel.isConnected) readmeZiel.innerHTML = `<h3 class="abschnitt-titel">Beschreibung</h3><article class="notiz">${markdown(text, { basis: null })}</article>`;
    }
  } catch (e) {
    if (ziel.isConnected) ziel.innerHTML = e.status === 409 || e.status === 404
      ? `<p class="leer">Dieses Fach hat noch keinen Quellcode, nur fertige Dateien.</p>`
      : `<p class="leer">Der Inhalt konnte nicht geladen werden. Schließ das Fach und öffne es noch einmal.</p>`;
  }
}

function dateiKnopf(a, herkunft = "") {
  const b = infoVon(zustand.nachName.get(a.repo) || { name: a.repo }).bereich;
  return `<button class="datei${zustand.geladen.has(a.repo + "/" + a.name) ? " fertig" : ""}" type="button" data-f="${fk(b)}" data-repo="${esc(a.repo)}" data-tag="${esc(a.tag)}" data-name="${esc(a.name)}" data-url="${esc(a.downloadUrl)}" data-groesse="${a.size}">
    <span class="datei-art">${esc(dateiArt(a.name))}</span>
    <span class="datei-name">${esc(a.name)}${herkunft ? `<span class="datei-herkunft">${herkunft}</span>` : ""}</span>
    <span class="datei-groesse">${groesse(a.size)}</span><span class="datei-laden" aria-hidden="true">${ikon("pfeil-runter", "")}</span>
  </button>`;
}

function schubladeAuf() {
  if (schublade.classList.contains("auf")) { $(".schublade-koerper").scrollTop = 0; return; }
  schubladeVorher = document.activeElement;
  schublade.hidden = false;
  schublade.classList.remove("zu");
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => requestAnimationFrame(() => schublade.classList.add("auf")));
  setTimeout(() => $(".schublade-koerper").focus({ preventScroll: true }), 60);
}
function schubladeZu(hashZurueck = true) {
  if (schublade.hidden) return;
  if (hashZurueck && location.hash.startsWith("#/projekt/")) { history.back(); return; }
  schublade.classList.remove("auf"); schublade.classList.add("zu");
  document.body.style.overflow = "";
  setTimeout(() => { schublade.hidden = true; schublade.classList.remove("zu"); }, ruhig.matches ? 0 : 270);
  schubladeVorher?.focus?.({ preventScroll: true });
}

/* ------------------------------------------------------------------ Großansicht */
let grossNr = 0, grossVorher = null;
function grossAuf(nr) {
  let lb = $("#grossansicht");
  if (!lb) {
    lb = document.createElement("div");
    lb.id = "grossansicht"; lb.className = "grossansicht"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true"); lb.setAttribute("aria-label", "Bild");
    lb.innerHTML = `<div class="gross-schatten" data-gross-zu></div>
      <figure class="gross-figur"><img alt=""></figure>
      <button class="rund-knopf gross-zu" type="button" data-gross-zu aria-label="Schließen"><svg aria-hidden="true"><use href="#i-zu"/></svg></button>
      <button class="rund-knopf gross-pfeil links" type="button" data-gross-weiter="-1" aria-label="Vorheriges Bild"><svg aria-hidden="true"><use href="#i-weiter"/></svg></button>
      <button class="rund-knopf gross-pfeil" type="button" data-gross-weiter="1" aria-label="Nächstes Bild"><svg aria-hidden="true"><use href="#i-weiter"/></svg></button>
      <span class="gross-zahl"></span>`;
    document.body.append(lb);
  }
  grossVorher = document.activeElement;
  lb.hidden = false;
  grossZeige(nr);
  $(".gross-zu", lb).focus();
}
async function grossZeige(nr) {
  const liste = zustand.galerie || [];
  if (!liste.length) return;
  grossNr = (nr + liste.length) % liste.length;
  const lb = $("#grossansicht"), img = $("img", lb);
  img.classList.remove("da");
  const url = await bildUrl(liste[grossNr]);
  if (url) { img.src = url; requestAnimationFrame(() => img.classList.add("da")); }
  $(".gross-zahl", lb).textContent = liste.length > 1 ? `${grossNr + 1} von ${liste.length}` : "";
  $$(".gross-pfeil", lb).forEach((b) => (b.hidden = liste.length < 2));
}
function grossZu() { const lb = $("#grossansicht"); if (lb && !lb.hidden) { lb.hidden = true; grossVorher?.focus?.({ preventScroll: true }); return true; } return false; }

/* ------------------------------------------------------------------ Herunterladen */
const ladeleiste = $("#ladeleiste");
function meldung(text, { fehler = false, dauer = 4200 } = {}) {
  const el = document.createElement("div");
  el.className = "meldung" + (fehler ? " fehler" : "");
  el.innerHTML = `<span class="ring-klein"></span><span class="meldung-text"></span>`;
  $(".meldung-text", el).textContent = text;
  ladeleiste.append(el);
  const weg = () => { el.classList.add("weg"); setTimeout(() => el.remove(), 260); };
  if (dauer) setTimeout(weg, dauer);
  return { el, weg, ring: (p) => $(".ring-klein", el).style.setProperty("--p", p), text: (t) => ($(".meldung-text", el).textContent = t) };
}

async function holeMitFortschritt(url, kopf, aufFortschritt, gesamt) {
  const r = await fetch(url, { headers: kopf });
  if (!r.ok) throw new ApiFehler(r.status, "");
  const laenge = +r.headers.get("Content-Length") || gesamt || 0;
  if (!r.body || !laenge) return r.blob();
  const leser = r.body.getReader(), teile = [];
  let da = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    teile.push(value); da += value.length;
    aufFortschritt(Math.min(1, da / laenge));
  }
  return new Blob(teile);
}
function speichern(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function ladeDatei(knopf) {
  if (knopf.dataset.laeuft) return;
  knopf.dataset.laeuft = "1";
  const { repo, tag, name, url } = knopf.dataset;
  const m = meldung(`${name} wird geladen`, { dauer: 0 });
  const setze = (p) => { knopf.style.setProperty("--fortschritt", p); m.ring(p); };
  try {
    const rel = await api(`/repos/${ORG}/${repo}/releases/tags/${encodeURIComponent(tag)}`);
    const asset = rel.assets.find((a) => a.name === name);
    if (!asset) throw new ApiFehler(404, "");
    const blob = await holeMitFortschritt(asset.url, { Authorization: `Bearer ${zustand.schluessel}`, Accept: "application/octet-stream" }, setze, asset.size);
    speichern(blob, name);
    knopf.classList.add("fertig");
    zustand.geladen.add(repo + "/" + name);
    m.text(`${name} ist heruntergeladen.`); m.ring(1);
    setTimeout(m.weg, 2600);
  } catch (e) {
    // Fallback: direkter GitHub-Link (braucht eine GitHub-Anmeldung in diesem Browser)
    m.text("Direkt geht es nicht, GitHub übernimmt den Download.");
    setTimeout(m.weg, 3600);
    window.open(url, "_blank", "noopener,noreferrer");
  } finally {
    delete knopf.dataset.laeuft;
    setTimeout(() => knopf.style.setProperty("--fortschritt", 0), 900);
  }
}

async function ladeQuellcode(knopf) {
  const repo = knopf.dataset.quellcode;
  const m = meldung(`Quellcode von ${infoVon(zustand.nachName.get(repo)).titel} wird gepackt`, { dauer: 0 });
  try {
    const blob = await holeMitFortschritt(`${API}/repos/${ORG}/${repo}/zipball`, { Authorization: `Bearer ${zustand.schluessel}` }, (p) => m.ring(p), 0);
    speichern(blob, `${repo}-quellcode.zip`);
    m.ring(1); m.text("Quellcode ist heruntergeladen."); setTimeout(m.weg, 2600);
  } catch {
    m.text("Direkt geht es nicht, GitHub übernimmt den Download."); setTimeout(m.weg, 3600);
    window.open(`https://github.com/${ORG}/${repo}/archive/HEAD.zip`, "_blank", "noopener,noreferrer");
  }
}

document.addEventListener("click", (e) => {
  const d = e.target.closest(".datei[data-repo], [data-laden]");
  if (d) { ladeDatei(d); return; }
  const s = e.target.closest("[data-slide]");
  if (s) { sliderZeige(sliderNr + +s.dataset.slide); return; }
  const pk = e.target.closest("[data-punkt]");
  if (pk) { sliderZeige(+pk.dataset.punkt); return; }
  const vk = e.target.closest("[data-video]");
  if (vk) { videoStart(vk); return; }
  const gb = e.target.closest("[data-gross]");
  if (gb) { grossAuf(+gb.dataset.gross); return; }
  if (e.target.closest("[data-gross-zu]")) { grossZu(); return; }
  const gw = e.target.closest("[data-gross-weiter]");
  if (gw) { grossZeige(grossNr + +gw.dataset.grossWeiter); return; }
  const q = e.target.closest("[data-quellcode]");
  if (q) { ladeQuellcode(q); return; }
  if (e.target.closest("[data-zu]") && e.target.closest("#schublade")) schubladeZu();
  if (e.target.closest("[data-zu]") && e.target.closest("#suche")) sucheZu();
  const filter = e.target.closest("[data-filter]");
  if (filter) { location.hash = `#/downloads/${filter.dataset.filter}`; }
});

/* ------------------------------------------------------------------ Downloads */
const ARTEN = [
  { id: "alle", name: "Alle", passt: () => true },
  { id: "programme", name: "Programme", passt: (n) => /\.(exe|msi|apk)$/i.test(n) },
  { id: "minecraft", name: "Plugins und Mods", passt: (n) => /\.jar$/i.test(n) },
  { id: "pakete", name: "Packs und Pakete", passt: (n) => /\.(zip|7z|rar)$/i.test(n) },
  { id: "sonstiges", name: "Sonstiges", passt: (n) => !/\.(exe|msi|apk|jar|zip|7z|rar)$/i.test(n) },
];
function zeigeDownloads(art = "alle") {
  const filter = ARTEN.find((a) => a.id === art) || ARTEN[0];
  const alle = zustand.repos.flatMap(dateienVon).sort((a, b) => new Date(b.datum) - new Date(a.datum) || a.name.localeCompare(b.name));
  const liste = alle.filter((a) => filter.passt(a.name));
  const summe = liste.reduce((s, a) => s + a.size, 0);
  $("#ansicht").innerHTML = `
    <div class="abschnitt-kopf"><div><p class="mono mono-akzent">Fertige Dateien</p><h2>Downloads</h2><p>${liste.length} ${liste.length === 1 ? "Datei" : "Dateien"}, zusammen ${groesse(summe)}. Ein Klick lädt direkt herunter, der Balken zeigt den Fortschritt.</p></div></div>
    <nav class="wahl" aria-label="Dateiarten">${ARTEN.map((a) => {
      const n = alle.filter((x) => a.passt(x.name)).length;
      return n ? `<a href="#/downloads/${a.id}" ${a.id === filter.id ? 'aria-current="true"' : ""}>${a.name} <small>${n}</small></a>` : "";
    }).join("")}</nav>
    <div class="liste-downloads">${liste.length
      ? liste.map((a) => dateiKnopf(a, `${esc(infoVon(zustand.nachName.get(a.repo)).titel)}, ${datum(a.datum)}`)).join("")
      : `<p class="leer">In dieser Art gibt es noch keine Dateien.</p>`}</div>`;
}

/* ------------------------------------------------------------------ Vault */
async function ladeVaultBaum() {
  if (zustand.vaultBaum) return zustand.vaultBaum;
  const t = await api(`/repos/${ORG}/${VAULT}/git/trees/HEAD?recursive=1`);
  const notizen = t.tree.filter((x) => x.type === "blob" && /\.md$/i.test(x.path) && !x.path.startsWith("."));
  zustand.vaultNotizen = notizen.map((n) => ({ pfad: n.path, name: n.path.split("/").pop().replace(/\.md$/i, "") }));
  const wurzel = { ordner: new Map(), notizen: [] };
  for (const n of zustand.vaultNotizen) {
    const teile = n.pfad.split("/"); teile.pop();
    let k = wurzel;
    for (const t of teile) { if (!k.ordner.has(t)) k.ordner.set(t, { ordner: new Map(), notizen: [] }); k = k.ordner.get(t); }
    k.notizen.push(n);
  }
  zustand.vaultBaum = wurzel;
  return wurzel;
}

function baumHtml(k, aktiv, tiefe = 0) {
  const ordner = [...k.ordner.entries()].sort((a, b) => a[0].localeCompare(b[0], "de"));
  const notizen = [...k.notizen].sort((a, b) => a.name.localeCompare(b.name, "de"));
  return ordner.map(([name, inner]) => {
    const offen = aktiv && aktiv.includes(`/${name}/`) || aktiv?.startsWith(`${name}/`) || tiefe === 0 && name === "Projects";
    return `<details class="vault-ordner" ${offen ? "open" : ""}><summary>${ikon("ordner", "")}${esc(name)}</summary>${baumHtml(inner, aktiv, tiefe + 1)}</details>`;
  }).join("") + notizen.map((n) => `<a class="vault-notiz" href="#/vault/${n.pfad.split("/").map(encodeURIComponent).join("/")}" ${n.pfad === aktiv ? 'aria-current="page"' : ""} data-name="${esc(n.name.toLowerCase())}">${esc(n.name)}</a>`).join("");
}

async function zeigeVault(pfad) {
  const ansicht = $("#ansicht");
  if (!$(".vault", ansicht)) {
    ansicht.innerHTML = `<div class="vault"><aside class="glas vault-liste" aria-label="Notizen"><input class="vault-suche" type="search" placeholder="Notizen filtern" aria-label="Notizen filtern"><div id="vault-baum"><div class="skelett"></div></div></aside><div class="glas vault-inhalt"><article id="vault-notiz" class="notiz"></article></div></div>`;
    $(".vault-suche", ansicht).addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      $$(".vault-notiz", ansicht).forEach((a) => { a.hidden = q && !a.dataset.name.includes(q); });
      $$(".vault-ordner", ansicht).forEach((d) => { if (q) d.open = true; d.hidden = q && !$$(".vault-notiz:not([hidden])", d).length; });
    });
  }
  let baum;
  try { baum = await ladeVaultBaum(); }
  catch { $("#vault-baum").innerHTML = `<p class="leer">Die Notizen konnten nicht geladen werden. Der Schlüssel braucht Zugriff auf ${VAULT}.</p>`; return; }
  const ziel = $("#vault-notiz");
  const start = pfad || zustand.vaultNotizen.find((n) => n.name === "Willkommen")?.pfad || zustand.vaultNotizen[0]?.pfad;
  $("#vault-baum").innerHTML = baumHtml(baum, start);
  if (!start) { ziel.innerHTML = `<p class="leer">Im Vault liegen noch keine Notizen.</p>`; return; }
  ziel.innerHTML = `<div class="skelett"></div>`;
  try {
    let text = zustand.notizCache.get(start);
    if (text == null) { text = await api(`/repos/${ORG}/${VAULT}/contents/${start.split("/").map(encodeURIComponent).join("/")}`, { roh: true }); zustand.notizCache.set(start, text); }
    const weg = start.split("/").slice(0, -1);
    ziel.innerHTML = `${weg.length ? `<div class="notiz-weg">${weg.map(esc).join(" / ")}</div>` : ""}${markdown(text, { titel: start.split("/").pop().replace(/\.md$/i, "") })}`;
    if (pfad) ziel.scrollIntoView({ block: "start", behavior: ruhig.matches ? "auto" : "smooth" });
  } catch { ziel.innerHTML = `<p class="leer">Diese Notiz konnte nicht geladen werden.</p>`; }
}

/* ------------------------------------------------------------------ Markdown (eigener, escapender Renderer) */
function inline(t) {
  let s = esc(t);
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, z, a) => wikiLink(z, a));
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, z, a) => wikiLink(z, a));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|#[^)\s]*)\)/g, (_, txt, url) => `<a href="${url}"${url.startsWith("http") ? ' target="_blank" rel="noopener noreferrer"' : ""}>${txt}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  s = s.replace(/==([^=]+)==/g, "<mark>$1</mark>").replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
function wikiLink(ziel, alias) {
  const name = ziel.split("#")[0].trim();
  const treffer = zustand.vaultNotizen.find((n) => n.name.toLowerCase() === name.toLowerCase());
  const text = alias || ziel;
  return treffer ? `<a class="wiki" href="#/vault/${treffer.pfad.split("/").map(encodeURIComponent).join("/")}">${text}</a>` : `<a class="wiki fehlt">${text}</a>`;
}
function markdown(quelle, { titel } = {}) {
  let text = quelle.replace(/\r\n?/g, "\n");
  let kopf = "";
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    text = text.slice(fm[0].length);
    const eig = fm[1].split("\n").map((l) => l.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean)
      .filter(([, k]) => !["tags"].includes(k) || true).map(([, k, v]) => `<span>${esc(k)}: <b>${esc(v.replace(/^["']|["']$/g, "").replace(/\[\[|\]\]/g, ""))}</b></span>`);
    if (eig.length) kopf = `<div class="eigenschaften">${eig.join("")}</div>`;
  }
  const zeilen = text.split("\n");
  let html = "", i = 0, hatH1 = false;
  const liste = []; // Stapel offener Listen
  const schliesseListen = (bis = 0) => { while (liste.length > bis) html += `</${liste.pop().typ}>`; };
  while (i < zeilen.length) {
    const z = zeilen[i];
    if (/^```/.test(z)) {
      schliesseListen();
      const block = []; i++;
      while (i < zeilen.length && !/^```/.test(zeilen[i])) block.push(zeilen[i++]);
      i++; html += `<pre><code>${esc(block.join("\n"))}</code></pre>`; continue;
    }
    let m;
    if ((m = z.match(/^(#{1,6})\s+(.*)$/))) {
      schliesseListen();
      const n = m[1].length; if (n === 1) hatH1 = true;
      html += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(z)) { schliesseListen(); html += "<hr>"; i++; continue; }
    if (/^>/.test(z)) {
      schliesseListen();
      const block = [];
      while (i < zeilen.length && /^>/.test(zeilen[i])) block.push(zeilen[i++].replace(/^>\s?/, ""));
      const c = block[0]?.match(/^\[!(\w+)\][-+]?\s*(.*)$/);
      if (c) block.shift();
      html += `<blockquote>${c ? `<div class="hinweis-titel">${inline(c[2] || c[1])}</div>` : ""}${markdown(block.join("\n"), {})}</blockquote>`;
      continue;
    }
    if (/^\|.*\|\s*$/.test(z) && /^\|?\s*:?-{2,}/.test(zeilen[i + 1] || "")) {
      schliesseListen();
      const zelle = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const kopfZ = zelle(z); i += 2;
      let t = `<table><thead><tr>${kopfZ.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>`;
      while (i < zeilen.length && /^\|.*\|\s*$/.test(zeilen[i])) t += `<tr>${zelle(zeilen[i++]).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`;
      html += t + "</tbody></table>"; continue;
    }
    if ((m = z.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      const tiefe = Math.floor(m[1].replace(/\t/g, "  ").length / 2) + 1;
      const typ = /\d/.test(m[2]) ? "ol" : "ul";
      while (liste.length > tiefe) html += `</${liste.pop().typ}>`;
      while (liste.length < tiefe) { liste.push({ typ }); html += `<${typ}>`; }
      const a = m[3].match(/^\[([ xX])\]\s+(.*)$/);
      html += a ? `<li class="aufgabe${a[1] !== " " ? " erledigt" : ""}"><i></i><span>${inline(a[2])}</span></li>` : `<li>${inline(m[3])}</li>`;
      i++; continue;
    }
    if (!z.trim()) { schliesseListen(); i++; continue; }
    schliesseListen();
    const absatz = [];
    while (i < zeilen.length && zeilen[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+[.)])\s|\|.*\|\s*$)/.test(zeilen[i])) absatz.push(zeilen[i++]);
    if (!absatz.length) { html += `<p>${inline(zeilen[i++])}</p>`; continue; }
    html += `<p>${absatz.map(inline).join("<br>")}</p>`;
  }
  schliesseListen();
  return (titel && !hatH1 ? `<h1>${esc(titel)}</h1>` : "") + kopf + html;
}

/* ------------------------------------------------------------------ Hilfe */
function zeigeHilfe() {
  $("#ansicht").innerHTML = `
  <div class="abschnitt-kopf"><div><p class="mono mono-akzent">Fragen und Antworten</p><h2>Hilfe</h2><p>Was hier liegt, wie es funktioniert und wie du andere hereinlässt.</p></div></div>
  <div class="hilfe">
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="violett"><svg><use href="#i-stapel"/></svg></span><h3>Was ist das Archiv?</h3>
      <p>Jedes Projekt ist ein Fach. Darin liegt der <strong>Quellcode</strong> und, wenn es welche gibt, die <strong>fertigen Dateien</strong>: Programme, Plugins, Packs.</p>
      <p>Alles liegt in privaten Repos der GitHub-Organisation NoRey-Archiv. Diese Seite zeigt es nur an, sie speichert selbst nichts.</p></section>
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="blau"><svg><use href="#i-pfeil-runter"/></svg></span><h3>Herunterladen</h3>
      <p>Ein Klick auf eine Datei lädt sie direkt herunter, der Balken zeigt den Fortschritt. <strong>Quellcode herunterladen</strong> packt das ganze Projekt als ZIP.</p>
      <p>Klappt das direkte Laden nicht, öffnet GitHub den Download. Dafür musst du in diesem Browser bei GitHub angemeldet sein.</p></section>
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="gruen"><svg><use href="#i-personen"/></svg></span><h3>Jemandem Zugriff geben</h3>
      <ol><li>Auf GitHub <a href="https://github.com/orgs/${ORG}/people" target="_blank" rel="noopener noreferrer">die Mitglieder von NoRey-Archiv</a> öffnen und die Person einladen.</li>
      <li>Sie sieht erst einmal nichts. Unter <strong>Repositories</strong> beim gewünschten Projekt <strong>Collaborators and teams</strong> öffnen und ihr <strong>Read</strong> geben.</li>
      <li>Die Person legt sich ihren eigenen Schlüssel an, wie auf der Startseite beschrieben.</li></ol>
      <p>Wegnehmen geht genauso: Person aus dem Projekt oder aus der Organisation entfernen.</p></section>
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="gelb"><svg><use href="#i-schloss"/></svg></span><h3>Der Schlüssel</h3>
      <p>Der Schlüssel liegt nur in diesem Browser. Ohne „angemeldet bleiben“ ist er weg, sobald der Tab zu ist.</p>
      <p>Geht ein Gerät verloren: <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener noreferrer">Schlüssel bei GitHub sperren</a>. Damit ist er sofort wertlos.</p></section>
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="orange"><svg><use href="#i-uhr"/></svg></span><h3>Neue Sachen sichern</h3>
      <p>Auf dem PC im Ordner <strong>Projekte\\Tresor\\werkzeuge</strong>:</p>
      <ol><li><strong>tresor_hochladen.py --alle</strong> sichert geänderten Quellcode.</li>
      <li><strong>tresor_releases.py</strong> lädt neue fertige Dateien hoch.</li></ol>
      <p>Neue Projekte erscheinen hier von selbst. Name und Bereich stehen in <strong>daten/katalog.json</strong> im Fach Tresor-Werkzeuge.</p></section>
    <section class="glas hilfe-karte"><span class="kachel-icon" data-f="rot"><svg><use href="#i-suche"/></svg></span><h3>Kurzbefehle</h3>
      <p><strong>Strg K</strong> öffnet die Suche, <strong>Esc</strong> schließt Suche und Fächer, die <strong>Pfeiltasten</strong> wählen in der Suche aus.</p></section>
  </div>`;
}

/* ------------------------------------------------------------------ Suche */
const suche = $("#suche"), sucheEingabe = $("#suche-eingabe"), sucheListe = $("#suche-liste");
let sucheTreffer = [], sucheWahl = 0, sucheVorher = null;
async function sucheAuf() {
  sucheVorher = document.activeElement;
  suche.hidden = false; sucheEingabe.value = ""; sucheZeichnen(); sucheEingabe.focus();
  ladeVaultBaum().then(() => !suche.hidden && sucheZeichnen()).catch(() => {});
}
function sucheZu() { suche.hidden = true; sucheVorher?.focus?.({ preventScroll: true }); }
function sucheZeichnen() {
  const q = sucheEingabe.value.trim().toLowerCase();
  const passt = (s) => !q || s.toLowerCase().includes(q);
  const projekte = zustand.repos.filter((r) => r.name !== VAULT).map((r) => ({ r, i: infoVon(r) }))
    .filter(({ r, i }) => passt(i.titel) || passt(r.name) || passt(i.satz)).slice(0, q ? 8 : 6)
    .map(({ r, i }) => ({ titel: i.titel, unter: i.satz, art: bereichName(i.bereich), b: i.bereich, repo: r.name, ziel: `#/projekt/${encodeURIComponent(r.name)}` }));
  const dateien = q ? zustand.repos.flatMap(dateienVon).filter((a) => passt(a.name)).slice(0, 6)
    .map((a) => ({ titel: a.name, unter: `${infoVon(zustand.nachName.get(a.repo)).titel}, ${groesse(a.size)}`, art: "Datei", b: infoVon(zustand.nachName.get(a.repo)).bereich, repo: a.repo, ziel: `#/projekt/${encodeURIComponent(a.repo)}` })) : [];
  const notizen = q ? zustand.vaultNotizen.filter((n) => passt(n.name)).slice(0, 6)
    .map((n) => ({ titel: n.name, unter: n.pfad.split("/").slice(0, -1).join(" / "), art: "Notiz", ziel: `#/vault/${n.pfad.split("/").map(encodeURIComponent).join("/")}` })) : [];
  sucheTreffer = [...projekte, ...dateien, ...notizen];
  sucheWahl = Math.min(sucheWahl, Math.max(0, sucheTreffer.length - 1));
  sucheListe.innerHTML = sucheTreffer.length
    ? sucheTreffer.map((t, i) => `<li role="option" id="st-${i}" aria-selected="${i === sucheWahl}" data-i="${i}">${t.repo ? projektIcon(t.repo) : t.b ? appIcon(t.b) : `<span class="app-icon" data-f="violett"><svg><use href="#i-notiz"/></svg></span>`}<span class="treffer-text"><b>${esc(t.titel)}</b>${t.unter ? `<small>${esc(t.unter)}</small>` : ""}</span><span class="art">${esc(t.art)}</span></li>`).join("")
    : `<li class="nichts">Nichts gefunden. Probier einen anderen Begriff.</li>`;
  sucheEingabe.setAttribute("aria-activedescendant", sucheTreffer.length ? `st-${sucheWahl}` : "");
}
function sucheWaehle(i) { const t = sucheTreffer[i]; if (!t) return; sucheZu(); location.hash = t.ziel; }
sucheEingabe.addEventListener("input", () => { sucheWahl = 0; sucheZeichnen(); });
sucheEingabe.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    sucheWahl = (sucheWahl + (e.key === "ArrowDown" ? 1 : -1) + sucheTreffer.length) % Math.max(1, sucheTreffer.length);
    sucheZeichnen(); $(`#st-${sucheWahl}`)?.scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") { e.preventDefault(); sucheWaehle(sucheWahl); }
});
sucheListe.addEventListener("click", (e) => { const li = e.target.closest("li[data-i]"); if (li) sucheWaehle(+li.dataset.i); });
sucheListe.addEventListener("pointermove", (e) => {
  const li = e.target.closest("li[data-i]"); if (li && +li.dataset.i !== sucheWahl) { sucheWahl = +li.dataset.i; $$("li[data-i]", sucheListe).forEach((x) => x.setAttribute("aria-selected", x === li)); }
});

/* ------------------------------------------------------------------ Tastatur und Fokusfalle */
document.addEventListener("keydown", (e) => {
  if ($("#archiv").hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); suche.hidden ? sucheAuf() : sucheZu(); return; }
  const lbOffen = $("#grossansicht") && !$("#grossansicht").hidden;
  if (lbOffen && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { grossZeige(grossNr + (e.key === "ArrowRight" ? 1 : -1)); return; }
  if (e.key === "Escape") { if (grossZu()) return; if (!suche.hidden) sucheZu(); else if (!schublade.hidden) schubladeZu(); return; }
  if (e.key === "Tab") {
    const kasten = !suche.hidden ? $(".suche-koerper") : !schublade.hidden ? $(".schublade-koerper") : null;
    if (!kasten) return;
    const fokus = $$('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])', kasten).filter((x) => !x.hidden && x.offsetParent);
    if (!fokus.length) return;
    const erst = fokus[0], letzt = fokus[fokus.length - 1];
    if (e.shiftKey && (document.activeElement === erst || document.activeElement === kasten)) { e.preventDefault(); letzt.focus(); }
    else if (!e.shiftKey && document.activeElement === letzt) { e.preventDefault(); erst.focus(); }
  }
});

/* ------------------------------------------------------------------ Start */
// Startseite: Leiste wird beim Scrollen zu Glas, Inhalte blenden ein wie auf der Static-Seite
const leisteStart = $(".leiste-start");
const leistePruefen = () => leisteStart.classList.toggle("gescrollt", scrollY > 24);
addEventListener("scroll", leistePruefen, { passive: true });
leistePruefen();
$$("[data-scroll]").forEach((a) => a.addEventListener("click", (e) => {
  e.preventDefault();
  $(a.getAttribute("href")).scrollIntoView({ behavior: ruhig.matches ? "auto" : "smooth" });
}));
$$("[data-jahr]").forEach((el) => (el.textContent = new Date().getFullYear()));
const leinwand = $("[data-polarlicht]");
if (leinwand) polarlicht(leinwand);

if ("IntersectionObserver" in window && !ruhig.matches) {
  document.documentElement.classList.add("bewegt");
  let schlange = [], geplant = false;
  const beob = new IntersectionObserver((eintraege) => {
    eintraege.forEach((e) => { if (e.isIntersecting) { schlange.push(e.target); beob.unobserve(e.target); } });
    if (geplant || !schlange.length) return;
    geplant = true;
    requestAnimationFrame(() => {
      schlange.forEach((el, i) => { el.style.setProperty("--v", `${50 + i * 80}ms`); el.classList.add("da"); });
      schlange = [];
      geplant = false;
    });
  }, { rootMargin: "0px 0px -8% 0px" });
  $$("#schloss [data-auf], #schloss [data-zeilen]").forEach((el) => beob.observe(el));
}
$("#schluessel-zeigen").addEventListener("click", (e) => {
  const sichtbar = eingabe.type === "text";
  eingabe.type = sichtbar ? "password" : "text";
  e.currentTarget.textContent = sichtbar ? "Zeigen" : "Verbergen";
  e.currentTarget.setAttribute("aria-pressed", String(!sichtbar));
  e.currentTarget.setAttribute("aria-label", sichtbar ? "Schlüssel anzeigen" : "Schlüssel verbergen");
});
eingabe.addEventListener("input", fehlerWeg);
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const s = eingabe.value.trim();
  if (!s) { zeigeFehler("Füg zuerst deinen GitHub-Schlüssel ein."); eingabe.focus(); return; }
  if (!/^(github_pat_|ghp_|gho_)[A-Za-z0-9_]{20,}$/.test(s)) { zeigeFehler("Das sieht nicht wie ein GitHub-Schlüssel aus. Er fängt mit „github_pat_“ an."); eingabe.focus(); return; }
  oeffnen(s);
});
$("#abschliessen").addEventListener("click", abschliessen);
$$("[data-abschliessen]").forEach((b) => b.addEventListener("click", abschliessen));
$("#suche-oeffnen").addEventListener("click", sucheAuf);
addEventListener("hashchange", () => { if (!$("#archiv").hidden) route(); });

const gespeichert = sessionStorage.getItem("archiv-schluessel") || localStorage.getItem("archiv-schluessel");
if (gespeichert) { eingabe.value = gespeichert; oeffnen(gespeichert, { gemerkt: true }); }
else eingabe.focus({ preventScroll: true });
