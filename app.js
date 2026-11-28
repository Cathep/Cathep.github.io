const LEAGUES = {
  football: [
    ["fra.1", "Ligue 1"],
    ["eng.1", "Premier League"],
    ["esp.1", "LaLiga"],
    ["ita.1", "Serie A"],
    ["ger.1", "Bundesliga"],
    ["uefa.champions", "Ligue des champions"],
    ["uefa.europa", "Ligue Europa"],
    ["ned.1", "Eredivisie"],
    ["por.1", "Liga Portugal"],
    ["bel.1", "Pro League"],
    ["tur.1", "Süper Lig"],
    ["usa.1", "MLS"],
  ],
  basketball: [
    ["nba", "NBA"],
    ["euroleague", "Euroleague"],
    ["acb", "ACB"],
    ["nbl", "NBL"],
    ["wnba", "WNBA"],
    ["mens-college-basketball", "NCAA"],
  ],
};

const state = {
  sport: "football",
  date: parisToday(),
  league: "all",
  query: "",
  fixtures: [],
  selected: null,
};

const listEl = document.querySelector("#list");
const chipsEl = document.querySelector("#chips");
const dayEl = document.querySelector("#day-label");

document.querySelectorAll("[data-sport]").forEach((button) => {
  button.addEventListener("click", () => {
    state.sport = button.dataset.sport;
    state.league = "all";
    state.selected = null;
    document.querySelectorAll("[data-sport]").forEach((item) => {
      item.setAttribute("aria-pressed", String(item === button));
    });
    renderChips();
    load();
  });
});
document.querySelector("#prev").addEventListener("click", () => shift(-1));
document.querySelector("#next").addEventListener("click", () => shift(1));
document.querySelector("#q").addEventListener("input", (event) => {
  state.query = event.target.value.trim().toLowerCase();
  renderList();
});

function parisToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shift(dir) {
  const base = new Date(`${state.date}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dir);
  state.date = base.toISOString().slice(0, 10);
  state.selected = null;
  load();
}

function renderChips() {
  const items = [["all", "Toutes"], ...LEAGUES[state.sport]];
  chipsEl.innerHTML = items
    .map(
      ([slug, name]) =>
        `<button type="button" data-league="${slug}" aria-pressed="${state.league === slug}">${name}</button>`,
    )
    .join("");
  chipsEl.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      state.league = button.dataset.league;
      renderChips();
      renderList();
    });
  });
}

function sportPath(sport) {
  return sport === "football" ? "soccer" : "basketball";
}

let packPromise = null;
function loadPack() {
  packPromise ??= fetch("fixtures.json")
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  return packPromise;
}

async function load() {
  dayEl.textContent = new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Paris",
  }).format(new Date(`${state.date}T12:00:00Z`));
  listEl.innerHTML = `<p class="empty">Chargement des matchs…</p>`;
  const ymd = state.date.replaceAll("-", "");
  const packed = (await loadPack())?.days?.[state.date]?.[state.sport] || [];
  state.fixtures = packed.slice().sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  const boards = await Promise.all(
    LEAGUES[state.sport].map(async ([slug, name]) => {
      try {
        const res = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/${sportPath(state.sport)}/${slug}/scoreboard?dates=${ymd}`,
        );
        if (!res.ok) return [];
        return parseBoard(await res.json(), state.sport, slug, name);
      } catch {
        return [];
      }
    }),
  );
  const live = boards.flat();
  if (!live.length) {
    if (!state.fixtures.length) renderList();
    return;
  }
  state.fixtures = live.sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  fillOdds(state.fixtures);
}

function parseBoard(payload, sport, slug, name) {
  const events = Array.isArray(payload?.events) ? payload.events : [];
  return events.flatMap((event) => {
    const comp = event.competitions?.[0];
    if (!comp) return [];
    const home = side(comp.competitors?.find((item) => item.homeAway === "home"));
    const away = side(comp.competitors?.find((item) => item.homeAway === "away"));
    if (!home || !away) return [];
    const type = comp.status?.type || {};
    const status = type.state === "in" || type.state === "post" ? type.state : "pre";
    return [
      {
        id: String(event.id),
        sport,
        league: name,
        slug,
        start: event.date,
        status,
        statusText: status === "post" ? (/susp/i.test(type.shortDetail || "") ? "Suspendu" : "Terminé") : status === "in" ? type.shortDetail || "Direct" : "",
        home,
        away,
        odds: oddsOf(comp.odds),
        oddsChecked: Boolean(oddsOf(comp.odds)),
      },
    ];
  });
}

function side(row) {
  if (!row?.team) return null;
  const team = row.team;
  return {
    name: team.displayName || team.name,
    short: team.shortDisplayName || team.displayName || team.name,
    score: row.score ?? "",
    logo: team.logo || "",
    form: typeof row.form === "string" ? row.form : "",
  };
}

function priced(value) {
  const n = num(value);
  return n == null || n === 0 ? null : n;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function dig(row, path) {
  return path.split(".").reduce((acc, key) => (acc == null ? null : acc[key]), row);
}

function mlOf(node) {
  if (typeof node === "number") return node;
  if (!node || typeof node !== "object") return null;
  return num(node.close?.odds ?? node.odds ?? node.moneyLine);
}

function oddsOf(raw) {
  const row = Array.isArray(raw) ? raw.find(Boolean) : raw;
  if (!row) return null;
  const homeMl = mlOf(dig(row, "moneyline.home")) ?? num(dig(row, "homeTeamOdds.moneyLine"));
  const awayMl = mlOf(dig(row, "moneyline.away")) ?? num(dig(row, "awayTeamOdds.moneyLine"));
  const drawMl = mlOf(dig(row, "moneyline.draw")) ?? num(dig(row, "drawOdds.moneyLine"));
  const total = num(row.overUnder);
  const spread =
    num(row.spread) ?? num(dig(row, "pointSpread.home.close.line")) ?? num(dig(row, "pointSpread.home.line"));
  const overOdds = priced(row.overOdds ?? dig(row, "total.over.close.odds"));
  const underOdds = priced(row.underOdds ?? dig(row, "total.under.close.odds"));
  const homeSpreadOdds = priced(dig(row, "homeTeamOdds.spreadOdds") ?? dig(row, "pointSpread.home.close.odds"));
  const awaySpreadOdds = priced(dig(row, "awayTeamOdds.spreadOdds") ?? dig(row, "pointSpread.away.close.odds"));
  if (homeMl == null && awayMl == null && total == null) return null;
  return { homeMl, awayMl, drawMl, total, spread, overOdds, underOdds, homeSpreadOdds, awaySpreadOdds };
}

async function fillOdds(fixtures) {
  const pending = fixtures.filter((fixture) => !fixture.odds || fixture.odds.spread == null);
  let cursor = 0;
  async function worker() {
    while (cursor < pending.length) {
      const fixture = pending[cursor++];
      if (state.fixtures !== fixtures) return;
      fixture.odds = mergeOdds(fixture.odds, await summaryOdds(fixture));
      fixture.oddsChecked = true;
      if (state.fixtures !== fixtures) return;
      renderList();
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}

function mergeOdds(base, extra) {
  if (!extra) return base;
  if (!base) return extra;
  const price = (a, b) => (a != null && a !== 0 ? a : b);
  return {
    homeMl: price(base.homeMl, extra.homeMl),
    awayMl: price(base.awayMl, extra.awayMl),
    drawMl: price(base.drawMl, extra.drawMl),
    total: base.total ?? extra.total,
    spread: base.spread ?? extra.spread,
    overOdds: price(base.overOdds, extra.overOdds),
    underOdds: price(base.underOdds, extra.underOdds),
    homeSpreadOdds: price(base.homeSpreadOdds, extra.homeSpreadOdds),
    awaySpreadOdds: price(base.awaySpreadOdds, extra.awaySpreadOdds),
  };
}

async function summaryOdds(fixture) {
  try {
    const res = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/${sportPath(fixture.sport)}/${fixture.slug}/summary?event=${fixture.id}`,
    );
    if (!res.ok) return null;
    const payload = await res.json();
    return oddsOf(payload.pickcenter) || oddsOf(payload.odds);
  } catch {
    return null;
  }
}

function american(ml) {
  if (ml > 0) return 100 / (ml + 100);
  if (ml < 0) return -ml / (-ml + 100);
  return 0;
}

function split(a, b) {
  if (a == null || b == null) return null;
  const left = american(a);
  const right = american(b);
  const sum = left + right;
  if (sum <= 0) return null;
  const home = Math.round((left / sum) * 100);
  return { left: home, right: 100 - home };
}

function market(fixture) {
  const odds = fixture.odds;
  if (!odds || odds.homeMl == null || odds.awayMl == null) return null;
  const homeRaw = american(odds.homeMl);
  const awayRaw = american(odds.awayMl);
  const drawRaw = fixture.sport === "football" && odds.drawMl != null ? american(odds.drawMl) : 0;
  const sum = homeRaw + awayRaw + drawRaw || 1;
  const home = Math.round((homeRaw / sum) * 100);
  const away = fixture.sport === "basketball" || odds.drawMl == null ? 100 - home : Math.round((awayRaw / sum) * 100);
  const draw = fixture.sport === "football" && odds.drawMl != null ? Math.max(0, 100 - home - away) : null;
  return { home, draw, away };
}

function decimal(ml) {
  if (ml == null) return "";
  const value = ml > 0 ? ml / 100 + 1 : 100 / Math.abs(ml) + 1;
  return value.toFixed(2);
}

function lineText(n) {
  const raw = String(n).replace(".", ",");
  return n > 0 ? "+" + raw : raw;
}

function reads(fixture, probs) {
  if (!probs) return [];
  const home = fixture.home.short;
  const away = fixture.away.short;
  const unit = fixture.sport === "football" ? "buts" : "points";
  const out = [
    { code: "1", title: home, mean: `Ça passe si ${home} gagne.`, p: probs.home, price: decimal(fixture.odds.homeMl) },
    { code: "2", title: away, mean: `Ça passe si ${away} gagne.`, p: probs.away, price: decimal(fixture.odds.awayMl) },
  ];
  if (probs.draw != null) {
    out.splice(1, 0, {
      code: "X",
      title: "Match nul",
      mean: "Ça passe si le match finit nul.",
      p: probs.draw,
      price: decimal(fixture.odds.drawMl),
    });
    out.push(
      {
        code: "1X",
        title: `${home} ou nul`,
        mean: `Ça passe si ${home} gagne, ou si le match est nul.`,
        p: Math.min(99, probs.home + probs.draw),
      },
      {
        code: "X2",
        title: `Nul ou ${away}`,
        mean: `Ça passe si le match est nul, ou si ${away} gagne.`,
        p: Math.min(99, probs.draw + probs.away),
      },
      {
        code: "12",
        title: `${home} ou ${away}`,
        mean: `Ça passe s'il y a un vainqueur. Le nul fait perdre.`,
        p: Math.min(99, probs.home + probs.away),
      },
    );
  }
  const cover = split(fixture.odds.homeSpreadOdds, fixture.odds.awaySpreadOdds);
  if (cover && fixture.odds.spread != null) {
    const line = fixture.odds.spread;
    const awayLine = line === 0 ? 0 : -line;
    out.push(
      {
        code: `Handicap 1 (${lineText(line)})`,
        title: home,
        mean: `${home} commence avec un handicap de ${lineText(line)} ${unit}. Ça passe s'il finit devant une fois ce handicap compté.`,
        p: cover.left,
        price: decimal(fixture.odds.homeSpreadOdds),
      },
      {
        code: `Handicap 2 (${lineText(awayLine)})`,
        title: away,
        mean: `${away} commence avec un handicap de ${lineText(awayLine)} ${unit}. Ça passe s'il finit devant une fois ce handicap compté.`,
        p: cover.right,
        price: decimal(fixture.odds.awaySpreadOdds),
      },
    );
  }
  const total = split(fixture.odds.overOdds, fixture.odds.underOdds);
  if (total && fixture.odds.total != null) {
    const n = String(fixture.odds.total).replace(".", ",");
    const more = fixture.odds.total + 0.5;
    const less = fixture.odds.total - 0.5;
    out.push(
      {
        code: `Plus de ${n}`,
        title: "Total",
        mean: `Ça passe s'il y a au moins ${String(more).replace(".", ",")} ${unit}.`,
        p: total.left,
        price: decimal(fixture.odds.overOdds),
      },
      {
        code: `Moins de ${n}`,
        title: "Total",
        mean: `Ça passe s'il y a au plus ${String(less).replace(".", ",")} ${unit}.`,
        p: total.right,
        price: decimal(fixture.odds.underOdds),
      },
    );
  }
  return out;
}

function retained(items) {
  if (!items.length) return [];
  return items.slice().sort((a, b) => b.p - a.p)[0] ? [items.slice().sort((a, b) => b.p - a.p)[0]] : [];
}

function when(fixture) {
  if (fixture.status !== "pre") return fixture.statusText;
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).format(
    new Date(fixture.start),
  );
}

function formText(form) {
  return (form || "")
    .replace(/[^WDL]/gi, "")
    .slice(-5)
    .split("")
    .map((c) => (c === "W" ? "V" : c === "L" ? "D" : "N"))
    .join("");
}

function visible() {
  return state.fixtures.filter((fixture) => {
    if (fixture.status === "post") return false;
    if (state.league !== "all" && fixture.slug !== state.league) return false;
    if (!state.query) return true;
    return `${fixture.home.name} ${fixture.away.name}`.toLowerCase().includes(state.query);
  });
}

function sentence(item) {
  return `${item.code} · ${item.title}`;
}

function cote(item) {
  return item.price ? item.price.replace(".", ",") : "";
}

function quote(fixture) {
  if (fixture.status === "post") return fixture.statusText || "Terminé";
  const kept = retained(reads(fixture, market(fixture)), fixture, market(fixture));
  if (kept[0]) return sentence(kept[0]);
  return fixture.oddsChecked ? "Pas de cote" : "Cote…";
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    if (char === "&") return "&" + "amp;";
    if (char === "<") return "&" + "lt;";
    if (char === ">") return "&" + "gt;";
    if (char === '"') return "&" + "quot;";
    return "&" + "#39;";
  });
}

function crest(club) {
  if (club.logo) return `<img src="${esc(club.logo)}" alt="" />`;
  return `<span class="fallback">${esc((club.short || "?").slice(0, 3))}</span>`;
}

function renderList() {
  const rows = visible().slice().sort((a, b) => a.start.localeCompare(b.start));
  const countEl = document.querySelector("#pick-count");
  if (countEl) countEl.textContent = String(rows.length);
  if (!rows.length) {
    listEl.innerHTML = `<p class="empty">Rien à prendre pour ce jour.</p>`;
    return;
  }
  listEl.innerHTML = rows
    .map((fixture) => {
      const probs = market(fixture);
      const kept = fixture.status === "post" ? [] : retained(reads(fixture, probs), fixture, probs);
      const line = kept[0] ? sentence(kept[0]) : "Pas de cote";
      const price = kept[0] ? cote(kept[0]) : "";
      const open = state.selected === fixture.id;
      const more = open && kept[0] ? `<p class="mean">${esc(kept[0].mean)}</p>${extraOdds(fixture, kept)}` : "";
      const stateLabel = fixture.status === "pre" ? "À venir" : fixture.statusText || "En cours";
      return `<article class="pick-card${open ? " open" : ""}">
        <p class="league-name">${esc(fixture.league)}</p>
        <div class="versus">
          <div class="club">${crest(fixture.home)}<span>${esc(fixture.home.name)}</span></div>
          <div class="kick"><strong>${esc(when(fixture))}</strong><span>${esc(stateLabel)}</span></div>
          <div class="club">${crest(fixture.away)}<span>${esc(fixture.away.name)}</span></div>
        </div>
        <button type="button" class="take" data-id="${esc(fixture.id)}">${esc(line)}${price ? ` · ${esc(price)}` : ""}</button>
        ${more}
      </article>`;
    })
    .join("");
  listEl.querySelectorAll(".take").forEach((button) => {
    button.addEventListener("click", () => {
      state.selected = state.selected === button.dataset.id ? null : button.dataset.id;
      renderList();
    });
  });
}

function extraOdds(fixture, kept) {
  const items = reads(fixture, market(fixture)).filter((item) => !kept.includes(item));
  if (!items.length) return "";
  const rows = items
    .map((item) => `<p><span>${esc(item.code)} · ${esc(item.title)}</span><span>${esc(cote(item) || `${item.p}%`)}</span></p>`)
    .join("");
  return `<div class="more">${rows}</div>`;
}

renderChips();
load();
