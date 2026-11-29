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

async function fetchBoards(sport, date) {
  const ymd = date.replaceAll("-", "");
  const boards = await Promise.all(
    LEAGUES[sport].map(async ([slug, name]) => {
      try {
        const res = await fetch(
          `https://site.api.espn.com/apis/site/v2/sports/${sportPath(sport)}/${slug}/scoreboard?dates=${ymd}`,
        );
        if (!res.ok) return [];
        return parseBoard(await res.json(), sport, slug, name);
      } catch {
        return [];
      }
    }),
  );
  return boards.flat();
}

async function load() {
  dayEl.textContent = new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Paris",
  }).format(new Date(`${state.date}T12:00:00Z`));
  listEl.innerHTML = `<p class="empty">Chargement des matchs…</p>`;
  const packed = (await loadPack())?.days?.[state.date]?.[state.sport] || [];
  state.fixtures = packed.slice().sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  const live = await fetchBoards(state.sport, state.date);
  if (!live.length) {
    if (!state.fixtures.length) renderList();
    return;
  }
  state.fixtures = live.sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  fillOdds(state.fixtures);
}

async function refreshLive() {
  const date = state.date;
  const sport = state.sport;
  const rows = await fetchBoards(sport, date);
  if (date !== state.date || sport !== state.sport || !rows.length) return;
  const known = new Map(state.fixtures.map((fixture) => [fixture.id, fixture]));
  let changed = false;
  for (const row of rows) {
    const prev = known.get(row.id);
    if (!prev) continue;
    if (prev.status !== row.status || prev.home.score !== row.home.score || prev.away.score !== row.away.score || prev.statusText !== row.statusText) {
      prev.status = row.status;
      prev.statusText = row.statusText;
      prev.home.score = row.home.score;
      prev.away.score = row.away.score;
      changed = true;
    }
  }
  if (changed) renderList();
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
  const pending = fixtures.filter((fixture) => fixture.status !== "post" && !fixture.dossier);
  let cursor = 0;
  async function worker() {
    while (cursor < pending.length) {
      const fixture = pending[cursor++];
      if (state.fixtures !== fixtures) return;
      await readDossier(fixture);
      if (state.fixtures !== fixtures) return;
      renderList();
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}

async function readDossier(fixture) {
  try {
    const res = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/${sportPath(fixture.sport)}/${fixture.slug}/summary?event=${fixture.id}`,
    );
    if (!res.ok) return;
    const payload = await res.json();
    fixture.odds = mergeOdds(fixture.odds, oddsOf(payload.pickcenter) || oddsOf(payload.odds));
    fixture.oddsChecked = true;
    const dossier = dossierFrom(payload, fixture);
    const lists = await Promise.all(
      [dossier.home, dossier.away].map(async (side) => {
        if (!side.id) return [];
        try {
          const r = await fetch(
            `https://site.api.espn.com/apis/site/v2/sports/${sportPath(fixture.sport)}/${fixture.slug}/teams/${side.id}/injuries`,
          );
          if (!r.ok) return [];
          return absenceNames(await r.json(), side.label);
        } catch {
          return [];
        }
      }),
    );
    dossier.absences = lists.flat();
    fixture.dossier = dossier;
    if (dossier.home.form) fixture.home.form = dossier.home.form;
    if (dossier.away.form) fixture.away.form = dossier.away.form;
  } catch {
    fixture.oddsChecked = true;
  }
}

function dossierFrom(payload, fixture) {
  const comps = payload.header?.competitions?.[0]?.competitors || [];
  const pack = (ha, label) => {
    const row = comps.find((item) => item.homeAway === ha);
    const id = row?.team?.id || "";
    const table = rankOf(payload.standings, id);
    const five = (payload.lastFiveGames || []).find((game) => String(game.team?.id) === String(id));
    return {
      id,
      label,
      form: typeof row?.form === "string" ? row.form : "",
      rank: table?.rank ?? null,
      record: table?.record || "",
      last: (five?.events || []).slice(0, 3).map((event) => {
        const homeScore = Number(event.homeTeamScore);
        const awayScore = Number(event.awayTeamScore);
        const atHome = String(event.homeTeamId) === String(id);
        return {
          opp: event.opponent?.displayName || "",
          result: event.gameResult || "",
          score: event.score || "",
          gf: atHome ? homeScore : awayScore,
          ga: atHome ? awayScore : homeScore,
          goals: Number.isFinite(homeScore) && Number.isFinite(awayScore) ? homeScore + awayScore : null,
        };
      }),
    };
  };
  const home = pack("home", fixture.home.short);
  const away = pack("away", fixture.away.short);
  const h2h = h2hOf(payload.seasonseries?.[0], home.id, away.id, fixture.home.short, fixture.away.short);
  return {
    home,
    away,
    h2h: h2h.text,
    h2hHome: h2h.homeWins,
    h2hAway: h2h.awayWins,
    absences: [],
    ready: true,
  };
}

function rankOf(standings, teamId) {
  const entries = standings?.groups?.[0]?.standings?.entries || [];
  const row = entries.find((entry) => String(entry.id) === String(teamId));
  if (!row) return null;
  const rank = row.stats?.find((stat) => stat.name === "rank");
  const overall = row.stats?.find((stat) => stat.name === "overall");
  return { rank: num(rank?.value), record: overall?.displayValue || "" };
}

function h2hOf(series, homeId, awayId, homeName, awayName) {
  const events = series?.events || [];
  let homeWins = 0;
  let awayWins = 0;
  let draws = 0;
  for (const event of events) {
    const homeScore = Number(event.homeTeamScore);
    const awayScore = Number(event.awayTeamScore);
    if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) continue;
    const fixtureHomeScore = String(event.homeTeamId) === String(homeId) ? homeScore : awayScore;
    const fixtureAwayScore = String(event.homeTeamId) === String(homeId) ? awayScore : homeScore;
    if (String(event.homeTeamId) !== String(homeId) && String(event.awayTeamId) !== String(homeId)) continue;
    if (fixtureHomeScore > fixtureAwayScore) homeWins += 1;
    else if (fixtureHomeScore < fixtureAwayScore) awayWins += 1;
    else draws += 1;
  }
  const total = homeWins + awayWins + draws;
  if (!total) return { text: "", homeWins: 0, awayWins: 0 };
  return {
    homeWins,
    awayWins,
    text: `Sur ${total} confrontations, ${homeName} en a gagné ${homeWins}, ${awayName} ${awayWins}, ${draws} nul${draws > 1 ? "s" : ""}.`,
  };
}

function absenceNames(data, team) {
  const rows = data?.injuries || data?.items || [];
  if (!Array.isArray(rows)) return [];
  return rows
    .slice(0, 4)
    .map((row) => {
      const name = row.athlete?.displayName || row.athlete?.fullName || row.displayName;
      if (!name) return "";
      const status = row.status || row.type?.description || "";
      return status ? `${name} (${team}, ${status})` : `${name} (${team})`;
    })
    .filter(Boolean);
}

function formPoints(form) {
  return String(form || "")
    .slice(-5)
    .split("")
    .reduce((sum, mark) => sum + (mark === "W" ? 3 : mark === "D" ? 1 : 0), 0);
}

function rankText(rank) {
  return rank === 1 ? "1er" : `${rank}e`;
}

function analyse(fixture) {
  const probs = market(fixture);
  const items = reads(fixture, probs);
  if (!items.length) return { pick: null, text: fixture.oddsChecked ? "Pas de cote pour ce match." : "Lecture des cotes…" };
  if (fixture.dossier?.ready) {
    const verdict = decide(items, fixture, probs, fixture.dossier);
    return { pick: verdict.pick, text: verdict.pick ? `${verdict.why} ${verdict.pick.mean}` : verdict.why };
  }
  return oddsLean(items, probs, fixture);
}

function oddsLean(items, probs, fixture) {
  const by = (code) => items.find((item) => item.code === code);
  const gap = probs.home - probs.away;
  if (gap >= 18) {
    const pick = probs.home >= 62 ? by("1") : by("1X");
    if (pick) return { pick, text: `${fixture.home.short} est clairement devant aux cotes. ${pick.mean}` };
  }
  if (gap <= -18) {
    const pick = probs.away >= 62 ? by("2") : by("X2");
    if (pick) return { pick, text: `${fixture.away.short} est clairement devant aux cotes. ${pick.mean}` };
  }
  const over = items.find((item) => item.code.startsWith("Plus de"));
  const under = items.find((item) => item.code.startsWith("Moins de"));
  if (over && over.p >= 56) return { pick: over, text: `Le marché voit du jeu. ${over.mean}` };
  if (under && under.p >= 56) return { pick: under, text: `Le marché voit un match fermé. ${under.mean}` };
  const pick = gap >= 0 ? by("1X") || by("1") : by("X2") || by("2");
  return { pick, text: pick ? `Match serré, je ne prends pas la victoire sèche. ${pick.mean}` : "Pas de cote." };
}

function weight(side, winPct, h2hWins) {
  let score = (h2hWins || 0) * 2;
  if (side.form) score += formPoints(side.form);
  if (side.rank) score += Math.max(0, 20 - side.rank);
  if (winPct != null) score += winPct / 5;
  for (const absence of side.absences || []) if (absence) score -= 4;
  return score;
}

function decide(items, fixture, probs, dossier) {
  const homeAbs = dossier.absences.filter((item) => item.includes(`(${fixture.home.short}`));
  const awayAbs = dossier.absences.filter((item) => item.includes(`(${fixture.away.short}`));
  dossier.home.absences = homeAbs;
  dossier.away.absences = awayAbs;
  const home = weight(dossier.home, probs.home, dossier.h2hHome);
  const away = weight(dossier.away, probs.away, dossier.h2hAway);
  const fav = home >= away ? "home" : "away";
  const lead = Math.abs(home - away);
  const name = fixture[fav].short;
  const hurt = (fav === "home" ? homeAbs : awayAbs).length > 0;
  const by = (code) => items.find((item) => item.code === code);
  const line = fixture.odds?.spread;
  const handicap =
    fav === "home" && line < 0
      ? items.find((item) => item.code.startsWith("Handicap 1"))
      : fav === "away" && line > 0
        ? items.find((item) => item.code.startsWith("Handicap 2"))
        : null;
  const deep = handicap && Math.abs(line) >= (fixture.sport === "football" ? 1 : 4);
  const margins = (dossier[fav].last || [])
    .filter((game) => game.result === "W" && Number.isFinite(game.gf) && Number.isFinite(game.ga))
    .map((game) => game.gf - game.ga);
  const margin = margins.length ? margins.reduce((sum, n) => sum + n, 0) / margins.length : 0;
  const need = fixture.sport === "football" ? 1.5 : Math.abs(line || 99);
  if (lead >= 8 && !hurt && margin >= need && deep) {
    return { pick: handicap, why: `${name} gagne souvent avec de l'écart. Je prends le handicap, pas la simple victoire.` };
  }
  if (lead >= 8 && !hurt) {
    const win = by(fav === "home" ? "1" : "2");
    if (win) return { pick: win, why: `${name} est devant sur la forme, le classement et les cotes. Victoire sèche.` };
  }
  if (lead >= 3) {
    const dc = by(fav === "home" ? "1X" : "X2") || by(fav === "home" ? "1" : "2");
    if (dc) {
      return {
        pick: dc,
        why: hurt
          ? `${name} a l'avantage, mais avec des absences. Pas de victoire sèche.`
          : `${name} a l'avantage, sans que ce soit assez net pour la victoire sèche.`,
      };
    }
  }
  const games = [...dossier.home.last, ...dossier.away.last].map((game) => game.goals).filter((n) => Number.isFinite(n));
  const pace = games.length >= 3 ? games.reduce((sum, n) => sum + n, 0) / games.length : null;
  const over = items.find((item) => item.code.startsWith("Plus de"));
  const under = items.find((item) => item.code.startsWith("Moins de"));
  const mark = fixture.odds?.total;
  const openGame = fixture.sport === "football" ? pace >= 3 : pace != null && mark != null && pace >= mark + 8;
  const shutGame = fixture.sport === "football" ? pace != null && pace <= 2.2 : pace != null && mark != null && pace <= mark - 8;
  if (openGame && over) return { pick: over, why: "Les deux se valent. Leurs derniers matchs sont ouverts, je prends le total." };
  if (shutGame && under) return { pick: under, why: "Les deux se valent. Leurs derniers matchs sont fermés, je prends le total." };
  const draw = by("X");
  if (draw && probs.draw >= 28) return { pick: draw, why: "Les dossiers se valent, et le nul est une issue réelle." };
  const either = by("12") || by("1") || by("2");
  return { pick: either, why: "Les dossiers se valent. Un vainqueur, sans choisir qui." };
}

function sideLine(name, side) {
  const parts = [];
  if (side.form) parts.push(`forme ${formText(side.form)}`);
  if (side.rank) parts.push(rankText(side.rank));
  if (side.record) parts.push(side.record);
  const last = side.last?.find((game) => game.opp);
  if (last) parts.push(`dernier ${last.result === "W" ? "V" : last.result === "L" ? "D" : "N"} ${last.score} contre ${last.opp}`);
  return parts.length ? `${name} : ${parts.join(", ")}.` : "";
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
      const read = analyse(fixture);
      const pick = read.pick;
      const line = pick ? `${sentence(pick)} · ${pick.p} %` : read.text;
      const price = pick ? cote(pick) : "";
      const open = state.selected === fixture.id;
      const more = `${read.text ? `<p class="mean">${esc(read.text)}</p>` : ""}${open && pick ? extraOdds(fixture, [pick]) : ""}`;
      const homeForm = formText(fixture.dossier?.home.form || fixture.home.form);
      const awayForm = formText(fixture.dossier?.away.form || fixture.away.form);
      const liveScore = fixture.status !== "pre";
      const clockText = liveScore ? `${fixture.home.score || 0} – ${fixture.away.score || 0}` : when(fixture);
      const stateLabel = fixture.status === "pre" ? "À venir" : fixture.status === "in" ? fixture.statusText || "Direct" : fixture.statusText;
      return `<article class="pick-card${open ? " open" : ""}">
        <p class="league-name">${esc(fixture.league)}</p>
        <div class="versus">
          <div class="club">${crest(fixture.home)}<span>${esc(fixture.home.name)}</span>${homeForm ? `<span class="form">${esc(homeForm)}</span>` : ""}</div>
          <div class="kick${fixture.status === "in" ? " live" : ""}"><strong>${esc(clockText)}</strong><span>${esc(stateLabel)}</span></div>
          <div class="club">${crest(fixture.away)}<span>${esc(fixture.away.name)}</span>${awayForm ? `<span class="form">${esc(awayForm)}</span>` : ""}</div>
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
  const items = reads(fixture, market(fixture))
    .filter((item) => !kept.some((pick) => pick.code === item.code))
    .sort((a, b) => b.p - a.p);
  if (!items.length) return "";
  const rows = items
    .map((item) => `<p><span>${esc(item.code)} · ${esc(item.title)}</span><span>${item.p} %${cote(item) ? ` · ${esc(cote(item))}` : ""}</span></p>`)
    .join("");
  return `<div class="more">${rows}</div>`;
}

renderChips();
load();
setInterval(refreshLive, 45000);
