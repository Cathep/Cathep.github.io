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
  slip: null,
  live: false,
};

const listEl = document.querySelector("#list");
const chipsEl = document.querySelector("#chips");
const dayEl = document.querySelector("#day-label");

document.querySelectorAll("[data-sport]").forEach((button) => {
  button.addEventListener("click", () => {
    state.sport = button.dataset.sport;
    state.league = "all";
    state.selected = null;
    state.live = false;
    document.querySelectorAll("[data-sport], [data-live]").forEach((item) => {
      item.setAttribute("aria-pressed", String(item === button));
    });
    renderChips();
    load();
  });
});
document.querySelector("[data-live]").addEventListener("click", () => {
  state.live = true;
  state.selected = null;
  document.querySelectorAll("[data-sport], [data-live]").forEach((item) => {
    item.setAttribute("aria-pressed", String(item.hasAttribute("data-live")));
  });
  renderList();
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

function shiftDate(iso, dir) {
  const base = new Date(`${iso}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + dir);
  return base.toISOString().slice(0, 10);
}

function parisDay(iso) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

async function fetchDay(sport, date) {
  const [same, prev] = await Promise.all([fetchBoards(sport, date), fetchBoards(sport, shiftDate(date, -1))]);
  const seen = new Set(same.map((fixture) => fixture.id));
  const carried = prev.filter((fixture) => !seen.has(fixture.id) && (fixture.status === "in" || parisDay(fixture.start) === date));
  return [...same, ...carried];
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
  state.slip = null;
  restoreSlip();
  const packed = (await loadPack())?.days?.[state.date]?.[state.sport] || [];
  state.fixtures = packed.slice().sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  const live = await fetchDay(state.sport, state.date);
  if (!live.length) {
    state.fixtures.forEach((fixture) => {
      fixture.read = true;
    });
    renderList();
    return;
  }
  state.fixtures = live.sort((a, b) => a.start.localeCompare(b.start));
  renderList();
  fillOdds(state.fixtures);
}

async function refreshLive() {
  const date = state.date;
  const sport = state.sport;
  const rows = await fetchDay(sport, date);
  if (date !== state.date || sport !== state.sport || !rows.length) return;
  const known = new Map(state.fixtures.map((fixture) => [fixture.id, fixture]));
  let changed = false;
  for (const row of rows) {
    const prev = known.get(row.id);
    if (!prev) continue;
    if (prev.status !== row.status || prev.home.score !== row.home.score || prev.away.score !== row.away.score || prev.statusText !== row.statusText || prev.minute !== row.minute) {
      prev.status = row.status;
      prev.statusText = row.statusText;
      prev.home.score = row.home.score;
      prev.away.score = row.away.score;
      prev.minute = row.minute;
      prev.period = row.period;
      prev.clockLeft = row.clockLeft;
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
    const clock = liveClock(type);
    return [
      {
        id: String(event.id),
        sport,
        league: name,
        slug,
        start: event.date,
        status,
        statusText: status === "post" ? (/susp/i.test(type.shortDetail || "") ? "Suspendu" : "Terminé") : status === "in" ? type.shortDetail || "Direct" : "",
        minute: clock.minute,
        period: clock.period,
        clockLeft: clock.left,
        home,
        away,
        odds: oddsOf(comp.odds),
        oddsChecked: Boolean(oddsOf(comp.odds)),
      },
    ];
  });
}

function liveClock(type) {
  const blob = `${type.displayClock || ""} ${type.shortDetail || ""} ${type.detail || ""}`;
  const period = Number(type.period) || null;
  if (/half-?time|mi-temps|\bHT\b/i.test(blob)) return { minute: 45, period, left: null };
  const mark = blob.match(/(\d{1,3})\s*'/);
  const clock = String(type.displayClock || "").match(/(\d{1,3}):(\d{2})/);
  const left = clock ? Number(clock[1]) + Number(clock[2]) / 60 : null;
  if (mark) return { minute: Number(mark[1]), period, left };
  if (clock && period == null) return { minute: Number(clock[1]), period, left };
  return { minute: null, period, left };
}

function liveIdea(fixture) {
  if (fixture.status !== "in") return null;
  const home = Number(fixture.home.score);
  const away = Number(fixture.away.score);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return null;
  const score = { h: home, a: away, total: home + away };
  if (fixture.sport === "basketball") return liveBasket(fixture, score);
  return liveFoot(fixture, score);
}

function liveFoot(fixture, score) {
  const min = fixture.minute;
  if (min == null) return null;
  const line = fixture.odds?.total;
  const probs = market(fixture);
  const half = min >= 45 && min <= 55;
  if (half && probs && Math.abs(score.h - score.a) === 1) {
    const homeLeads = score.h > score.a;
    const trailer = homeLeads ? fixture.away : fixture.home;
    const trailerP = homeLeads ? probs.away : probs.home;
    const leaderP = homeLeads ? probs.home : probs.away;
    if (trailerP >= 58 && trailerP >= leaderP + 8) {
      const code = homeLeads ? "X2" : "1X";
      return {
        line: `${code} · ${trailer.short} ou nul`,
        text: `${score.h}-${score.a} vers la mi-temps. ${trailer.short} était devant avant le coup d'envoi et n'est mené que d'un but. Je ne prends pas la victoire sèche.`,
      };
    }
  }
  if (min < 70 || line == null) return null;
  const need = Math.floor(line) + 1 - score.total;
  if (need < 2 || score.total > 1) return null;
  const shown = String(line).replace(".", ",");
  return {
    line: `Moins de ${shown}`,
    text: `${score.h}-${score.a} à la ${min}e. Il manque encore ${need} buts pour dépasser ${shown}. Le match, pour l'instant, est fermé.`,
  };
}

function liveBasket(fixture, score) {
  const period = fixture.period;
  const line = fixture.odds?.total;
  if (!period || period < 3 || line == null || fixture.clockLeft == null) return null;
  const played = (period - 1) * 12 + (12 - fixture.clockLeft);
  if (played < 30) return null;
  const pace = (score.total / played) * 48;
  const shown = String(line).replace(".", ",");
  if (pace >= line + 16 && score.total < line) {
    return {
      line: `Plus de ${shown}`,
      text: `${score.h}-${score.a}, QT${period}. Le rythme est au-dessus de la ligne ${shown}.`,
    };
  }
  if (pace <= line - 16 && score.total + 10 < line) {
    return {
      line: `Moins de ${shown}`,
      text: `${score.h}-${score.a}, QT${period}. Le rythme est trop bas pour la ligne ${shown}.`,
    };
  }
  return null;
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
    const extra = await Promise.all(
      [dossier.home, dossier.away].map(async (side) => {
        if (!side.id) return { absences: [], venue: null };
        const path = `https://site.api.espn.com/apis/site/v2/sports/${sportPath(fixture.sport)}/${fixture.slug}/teams/${side.id}`;
        const [inj, sch] = await Promise.all([
          fetch(`${path}/injuries`).then((res) => (res.ok ? res.json() : null)).catch(() => null),
          fetch(`${path}/schedule`).then((res) => (res.ok ? res.json() : null)).catch(() => null),
        ]);
        return { absences: inj ? absenceNames(inj, side.label) : [], venue: splitFrom(sch, side.id) };
      }),
    );
    dossier.absences = extra.flatMap((item) => item.absences);
    dossier.home.venue = extra[0].venue;
    dossier.away.venue = extra[1].venue;
    fixture.dossier = dossier;
    if (dossier.home.form) fixture.home.form = dossier.home.form;
    if (dossier.away.form) fixture.away.form = dossier.away.form;
  } catch {
    fixture.oddsChecked = true;
  } finally {
    fixture.read = true;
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
      points: table?.points ?? null,
      played: table?.played ?? null,
      gd: table?.gd ?? null,
      scoredPg: paceOf(table, boxOf(payload, id), fixture.sport).scored,
      concededPg: paceOf(table, boxOf(payload, id), fixture.sport).conceded,
      scorer: topScorer(payload, id),
      last: (five?.events || [])
        .slice()
        .sort((a, b) => String(b.gameDate || "").localeCompare(String(a.gameDate || "")))
        .slice(0, 5)
        .map((event) => {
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
          away: event.atVs === "@",
          date: event.gameDate || "",
        };
      }),
    };
  };
  const home = pack("home", fixture.home.short);
  const away = pack("away", fixture.away.short);
  fillRecent(home);
  fillRecent(away);
  const h2h = h2hOf(payload.seasonseries?.[0], home.id, away.id, fixture.home.short, fixture.away.short, fixture.sport === "football" ? "buts" : "points");
  return {
    home,
    away,
    h2h: h2h.text,
    h2hHome: h2h.homeWins,
    h2hAway: h2h.awayWins,
    meetings: h2h.meetings,
    absences: [],
    ready: true,
  };
}

function rankOf(standings, teamId) {
  const groups = standings?.groups || [];
  const entries = groups.flatMap((group) => group.standings?.entries || []);
  const row = entries.find((entry) => String(entry.id) === String(teamId) || String(entry.team?.id) === String(teamId));
  if (!row) return null;
  const read = (name) => row.stats?.find((stat) => stat.name === name);
  const overall = read("overall");
  return {
    rank: num(read("rank")?.value),
    record: overall?.displayValue || "",
    points: num(read("points")?.value),
    played: num(read("gamesPlayed")?.value),
    gd: num(String(read("pointDifferential")?.displayValue || "").replace("+", "")),
  };
}

function boxOf(payload, teamId) {
  const team = (payload.boxscore?.teams || []).find((item) => String(item.team?.id) === String(teamId));
  const map = {};
  for (const stat of team?.statistics || []) map[stat.name] = stat.displayValue;
  return map;
}

function paceOf(table, box, sport) {
  const read = (key) => {
    const raw = box?.[key];
    if (raw == null) return null;
    const n = Number(String(raw).replace("+", "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  if (sport === "basketball") return { scored: read("avgPoints"), conceded: read("avgPointsAgainst") };
  const played = table?.played;
  const scored = read("totalGoals");
  const conceded = read("goalsConceded");
  if (!played || scored == null || conceded == null) return { scored: null, conceded: null };
  return { scored: scored / played, conceded: conceded / played };
}

function topScorer(payload, teamId) {
  const block = (payload.leaders || []).find((item) => String(item.team?.id) === String(teamId));
  const list = block?.leaders?.find((item) => /goal|point/i.test(item.name || ""));
  const row = list?.leaders?.[0];
  if (!row?.athlete?.displayName) return null;
  const found = String(row.displayValue || "").match(/Goals:\s*(\d+(?:[.,]\d+)?)/i) || String(row.displayValue || "").match(/(\d+(?:[.,]\d+)?)\s*$/);
  return { name: row.athlete.displayName, goals: found ? found[1].replace(".", ",") : "" };
}

function emptySplit() {
  return { w: 0, d: 0, l: 0, gf: 0, ga: 0, n: 0, cs: 0, blank: 0 };
}

function splitFrom(payload, teamId) {
  const events = (payload?.events || []).filter((event) => event.competitions?.[0]?.status?.type?.state === "post");
  const home = emptySplit();
  const away = emptySplit();
  const ordered = events.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  let streak = "";
  for (const event of ordered) {
    const comps = event.competitions?.[0]?.competitors || [];
    const me = comps.find((item) => String(item.team?.id || item.id) === String(teamId));
    const them = comps.find((item) => item !== me);
    if (!me || !them) continue;
    const gf = Number(me.score?.value);
    const ga = Number(them.score?.value);
    if (!Number.isFinite(gf) || !Number.isFinite(ga)) continue;
    const box = me.homeAway === "home" ? home : away;
    box.n += 1;
    box.gf += gf;
    box.ga += ga;
    if (gf > ga) box.w += 1;
    else if (gf < ga) box.l += 1;
    else box.d += 1;
    if (ga === 0) box.cs += 1;
    if (gf === 0) box.blank += 1;
    if (streak.length < 5) streak += gf > ga ? "W" : gf < ga ? "L" : "D";
  }
  if (!home.n && !away.n) return null;
  return { home, away, streak };
}

function recordLine(side, atHome, sport) {
  const rec = atHome ? side.venue?.home : side.venue?.away;
  if (!rec || rec.n < 3) return "";
  const digits = sport === "football" ? 2 : 1;
  const place = atHome ? "à domicile" : "à l'extérieur";
  let line = `${side.label} ${place}, sur ${rec.n} : ${rec.w} victoires, ${rec.d} nuls, ${rec.l} défaites, ${fr(rec.gf / rec.n, digits)} marqués, ${fr(rec.ga / rec.n, digits)} encaissés`;
  if (sport === "football" && rec.blank >= 2) line += `, ${rec.blank} fois sans marquer`;
  if (sport === "football" && rec.cs >= 2) line += `, ${rec.cs} fois sans encaisser`;
  return `${line}.`;
}

function streakLine(side) {
  const streak = side.venue?.streak || "";
  if (streak.length < 3) return "";
  const marks = [...streak].map((mark) => (mark === "W" ? "V" : mark === "L" ? "D" : "N")).join("");
  if (streak.startsWith("LLL")) return `${side.label} a perdu ses 3 derniers (${marks}).`;
  if (streak.startsWith("WWW")) return `${side.label} a gagné ses 3 derniers (${marks}).`;
  const draws = [...streak].filter((mark) => mark === "D").length;
  if (draws >= 3) return `${side.label} : ${marks}, trop de nuls.`;
  if (!streak.includes("L")) return `${side.label} est invaincu sur cette série (${marks}).`;
  return "";
}

function placeExpect(home, away, sport) {
  const take = (side, atHome) => {
    const rec = atHome ? side.venue?.home : side.venue?.away;
    if (rec && rec.n >= 3) return { scored: rec.gf / rec.n, conceded: rec.ga / rec.n, venue: true };
    if (side.scoredPg != null) return { scored: side.scoredPg, conceded: side.concededPg, venue: false };
    return null;
  };
  const h = take(home, true);
  const a = take(away, false);
  if (!h || !a) return null;
  const foot = sport === "football";
  const bump = foot ? (h.venue && a.venue ? 0.05 : 0.12) : h.venue && a.venue ? 0.4 : 1.2;
  const hx = (h.scored + a.conceded) / 2 + bump;
  const ax = (a.scored + h.conceded) / 2;
  return { hx, ax, total: hx + ax, venue: h.venue && a.venue };
}

function fillRecent(side) {
  if (side.scoredPg != null || side.last.length < 3) return;
  const scored = side.last.map((game) => game.gf).filter((n) => Number.isFinite(n));
  const conceded = side.last.map((game) => game.ga).filter((n) => Number.isFinite(n));
  if (scored.length < 3 || conceded.length < 3) return;
  side.scoredPg = scored.reduce((sum, n) => sum + n, 0) / scored.length;
  side.concededPg = conceded.reduce((sum, n) => sum + n, 0) / conceded.length;
  side.ratesFrom = "recent";
}

function h2hOf(series, homeId, awayId, homeName, awayName, unit) {
  const events = series?.events || [];
  let homeWins = 0;
  let awayWins = 0;
  let draws = 0;
  const meetings = [];
  const goalTotals = [];
  for (const event of events) {
    const sides = event.competitors || [];
    const homeRow = sides.find((item) => String(item.team?.id) === String(homeId));
    const awayRow = sides.find((item) => String(item.team?.id) === String(awayId));
    const homeScore = Number(homeRow?.score);
    const awayScore = Number(awayRow?.score);
    if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) continue;
    if (homeScore > awayScore) homeWins += 1;
    else if (homeScore < awayScore) awayWins += 1;
    else draws += 1;
    if (meetings.length < 3) meetings.push(`${homeName} ${homeScore}-${awayScore} ${awayName}`);
    goalTotals.push(homeScore + awayScore);
  }
  const total = homeWins + awayWins + draws;
  if (!total) return { text: "", homeWins: 0, awayWins: 0, meetings: [] };
  const avg = goalTotals.reduce((sum, n) => sum + n, 0) / goalTotals.length;
  return {
    homeWins,
    awayWins,
    meetings,
    text: `Confrontations : ${homeName} ${homeWins}, nul ${draws}, ${awayName} ${awayWins}. ${meetings.join(", ")}. ${goalTotals.length ? `${avg.toFixed(1).replace(".", ",")} ${unit} de moyenne.` : ""}`,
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
    return { pick: verdict.pick, text: verdict.why, html: verdict.html };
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

function fr(n, digits) {
  if (n == null || !Number.isFinite(n)) return "";
  return n.toFixed(digits).replace(".", ",");
}

function portrait(side, sport) {
  const where = side.ratesFrom === "recent" ? "sur ses 5 derniers" : "cette saison";
  const bits = [];
  if (side.rank) bits.push(rankText(side.rank));
  if (side.points != null && sport === "football") bits.push(`${side.points} pts`);
  if (side.record) bits.push(side.record);
  let line = side.label;
  if (bits.length) line += ` (${bits.join(", ")})`;
  if (side.scoredPg != null && side.concededPg != null) {
    const digits = sport === "football" ? 2 : 1;
    const unit = sport === "football" ? "buts" : "points";
    line += ` marque ${fr(side.scoredPg, digits)} ${unit}/match et en encaisse ${fr(side.concededPg, digits)}, ${where}`;
  }
  if (side.scorer?.name) line += `. Meilleur buteur : ${side.scorer.name}${side.scorer.goals ? ` (${side.scorer.goals})` : ""}`;
  return `${line}.`;
}

function recentLine(side) {
  if (!side.last?.length) return "";
  const gf = side.last.reduce((sum, game) => sum + (Number.isFinite(game.gf) ? game.gf : 0), 0);
  const ga = side.last.reduce((sum, game) => sum + (Number.isFinite(game.ga) ? game.ga : 0), 0);
  const marks = side.last.map((game) => (game.result === "W" ? "V" : game.result === "L" ? "D" : "N")).join("");
  const sample = side.last
    .slice(0, 3)
    .map((game) => `${game.result === "W" ? "V" : game.result === "L" ? "D" : "N"} ${game.score} ${game.away ? "ext." : "dom."} contre ${game.opp}`)
    .join(", ");
  return `${side.label}, 5 derniers (${marks}) : ${gf} marqués, ${ga} encaissés. ${sample}.`;
}

function expectScore(home, away, sport) {
  if (home.scoredPg == null || away.scoredPg == null || home.concededPg == null || away.concededPg == null) return null;
  const bump = sport === "football" ? 0.12 : 1.2;
  const hx = (home.scoredPg + away.concededPg) / 2 + bump;
  const ax = (away.scoredPg + home.concededPg) / 2;
  return { hx, ax, total: hx + ax };
}

function scorerOut(side) {
  if (!side.scorer?.name) return false;
  const last = side.scorer.name.split(" ").slice(-1)[0].toLowerCase();
  return (side.absences || []).some((item) => item.toLowerCase().includes(last));
}

function venueGames(side, atHome) {
  return (side.last || []).filter((game) => Boolean(game.away) !== Boolean(atHome));
}

function venueLine(side, atHome) {
  const games = venueGames(side, atHome);
  if (games.length < 2) return "";
  const gf = games.reduce((sum, game) => sum + (Number.isFinite(game.gf) ? game.gf : 0), 0);
  const ga = games.reduce((sum, game) => sum + (Number.isFinite(game.ga) ? game.ga : 0), 0);
  const marks = games.map((game) => (game.result === "W" ? "V" : game.result === "L" ? "D" : "N")).join("");
  return `${side.label} ${atHome ? "à domicile" : "à l'extérieur"} (${marks}) : ${gf} marqués, ${ga} encaissés.`;
}

function restDays(kickoff, side) {
  const played = side.last?.[0]?.date;
  if (!played || !kickoff) return null;
  const days = (new Date(kickoff) - new Date(played)) / 86400000;
  return Number.isFinite(days) ? Math.round(days) : null;
}

function restText(kickoff, side) {
  const days = restDays(kickoff, side);
  if (days == null) return "";
  if (days <= 3) return `${side.label} a joué il y a ${days} jour${days > 1 ? "s" : ""}.`;
  if (days >= 8) return `${side.label} n'a pas joué depuis ${days} jours.`;
  return "";
}

function weight(side, winPct, h2hWins, attack, atHome, kickoff) {
  let score = (h2hWins || 0) * 2;
  if (side.form) score += formPoints(side.form);
  if (side.rank) score += Math.max(0, 20 - side.rank);
  if (winPct != null) score += winPct / 8;
  if (attack != null && side.concededPg != null) score += (attack - side.concededPg) * (side.scoredPg > 40 ? 0.35 : 3);
  score += venueGames(side, atHome).reduce((sum, game) => sum + (game.result === "W" ? 3 : game.result === "D" ? 1 : 0), 0);
  const season = atHome ? side.venue?.home : side.venue?.away;
  if (season?.n >= 3) score += ((season.w * 3 + season.d) / season.n) * 3;
  const days = restDays(kickoff, side);
  if (days != null && days <= 3) score -= 2;
  if (days != null && days >= 8) score += 1;
  if (scorerOut(side)) score -= 6;
  else score -= Math.min(3, (side.absences || []).length);
  return score;
}

function lastTotals(side) {
  const games = (side.last || []).filter((game) => Number.isFinite(game.gf) && Number.isFinite(game.ga));
  if (games.length < 3) return null;
  const gf = games.reduce((sum, game) => sum + game.gf, 0);
  const ga = games.reduce((sum, game) => sum + game.ga, 0);
  return { n: games.length, gf, ga };
}

function poissonAtLeast(lambda, min) {
  if (!(lambda > 0)) return 0;
  let term = Math.exp(-lambda);
  let below = 0;
  for (let i = 0; i < min; i += 1) {
    below += term;
    term *= lambda / (i + 1);
  }
  return Math.max(0, Math.min(99, Math.round((1 - below) * 100)));
}

function teamOver(name, lambda, recent) {
  const hot = recent && recent.gf / recent.n >= 1.8;
  if (lambda == null || (lambda < 1.7 && !hot)) return null;
  const used = hot ? Math.max(lambda, recent.gf / recent.n * 0.72) : lambda;
  const p = poissonAtLeast(used, 2);
  if (p < 60) return null;
  return {
    code: "Plus de 1,5",
    title: name,
    p,
    price: "",
    mean: `Ça passe si ${name} marque au moins 2 buts.`,
  };
}

function sheet(forts, faibles, avis) {
  const block = (title, rows, kind) =>
    rows.length
      ? `<p class="rep-title">${title}</p>${rows
          .map((row) => `<div class="point ${kind}"><strong>${esc(row.title)}</strong><span>${esc(row.body)}</span></div>`)
          .join("")}`
      : "";
  return `${block("Points forts", forts, "good")}${block("Points faibles", faibles, "bad")}<p class="rep-title">Avis</p><p class="mean">${esc(avis)}</p>`;
}

function decide(items, fixture, probs, dossier) {
  const homeAbs = dossier.absences.filter((item) => item.includes(`(${fixture.home.short}`));
  const awayAbs = dossier.absences.filter((item) => item.includes(`(${fixture.away.short}`));
  dossier.home.absences = homeAbs;
  dossier.away.absences = awayAbs;
  const sport = fixture.sport;
  const foot = sport === "football";
  const exp = placeExpect(dossier.home, dossier.away, sport);
  const homeW = weight(dossier.home, probs.home, dossier.h2hHome, exp?.hx, true, fixture.start);
  const awayW = weight(dossier.away, probs.away, dossier.h2hAway, exp?.ax, false, fixture.start);
  const fav = homeW >= awayW ? "home" : "away";
  const dog = fav === "home" ? "away" : "home";
  const lead = Math.abs(homeW - awayW);
  const name = fixture[fav].short;
  const other = fixture[dog].short;
  const favSide = dossier[fav];
  const dogSide = dossier[dog];
  const by = (code) => items.find((item) => item.code === code);
  const xgFav = fav === "home" ? exp?.hx : exp?.ax;
  const xgDog = fav === "home" ? exp?.ax : exp?.hx;
  const gap = xgFav != null && xgDog != null ? xgFav - xgDog : null;
  const digits = foot ? 2 : 1;
  const unit = foot ? "buts" : "points";
  const facts = [];
  const places = [dossier.home, dossier.away]
    .filter((side) => side.rank)
    .map((side) => `${side.label} ${rankText(side.rank)}${side.points != null && foot ? ` (${side.points} pts)` : ""}`);
  if (places.length) facts.push(`${places.join(", ")}.`);
  const seasonHome = recordLine(dossier.home, true, sport);
  const seasonAway = recordLine(dossier.away, false, sport);
  if (seasonHome) facts.push(seasonHome);
  if (seasonAway) facts.push(seasonAway);
  if (!seasonHome && !seasonAway && dossier.home.scoredPg != null && dossier.away.scoredPg != null) {
    facts.push(
      `${dossier.home.label} : ${fr(dossier.home.scoredPg, digits)} ${unit} marqués, ${fr(dossier.home.concededPg, digits)} encaissés. ${dossier.away.label} : ${fr(dossier.away.scoredPg, digits)} marqués, ${fr(dossier.away.concededPg, digits)} encaissés.`,
    );
  }
  const streaks = [streakLine(dossier.home), streakLine(dossier.away)].filter(Boolean).join(" ");
  if (streaks) facts.push(streaks);
  if (!seasonHome) {
    const atHome = venueLine(dossier.home, true);
    if (atHome) facts.push(atHome);
  }
  if (!seasonAway) {
    const onRoad = venueLine(dossier.away, false);
    if (onRoad) facts.push(onRoad);
  }
  if (dossier.h2h) facts.push(dossier.h2h);
  const rest = [restText(fixture.start, dossier.home), restText(fixture.start, dossier.away)].filter(Boolean).join(" ");
  if (rest) facts.push(rest);
  const absent = [...homeAbs, ...awayAbs];
  if (absent.length) facts.push(`Absences : ${absent.slice(0, 4).join(", ")}.`);
  if (exp) {
    facts.push(
      foot
        ? `Au lieu du match : ${fr(exp.hx, 2)} buts pour ${fixture.home.short}, ${fr(exp.ax, 2)} pour ${fixture.away.short}.`
        : `Au lieu du match : ${fr(exp.hx, 1)} points pour ${fixture.home.short}, ${fr(exp.ax, 1)} pour ${fixture.away.short}.`,
    );
  }
  const oddsFav = probs.home === probs.away ? "" : probs.home > probs.away ? "home" : "away";
  if (oddsFav && oddsFav !== fav && lead >= 3) {
    facts.push(`Les cotes placent ${fixture[oddsFav].short} devant. La forme, le lieu et le classement placent ${name}. Je suis le dossier, pas la cote.`);
  }
  const h2hGames = (dossier.h2hHome || 0) + (dossier.h2hAway || 0);
  const h2hFav = dossier.h2hHome === dossier.h2hAway ? "" : dossier.h2hHome > dossier.h2hAway ? "home" : "away";
  const h2hBlocks = Boolean(h2hFav && h2hFav !== fav && h2hGames >= 3);
  if (h2hBlocks) facts.push(`Le face-à-face donne ${fixture[h2hFav].short}, pas ${name}. Pas de victoire sèche.`);
  const recentFav = lastTotals(favSide);
  const goalsPick = foot ? teamOver(name, xgFav, recentFav) : null;
  const forts = [];
  const faibles = [];
  if (recentFav && recentFav.gf / recentFav.n >= 1.5) {
    forts.push({
      title: "Une attaque qui marque",
      body: `${name} a marqué ${recentFav.gf} buts et en a encaissé ${recentFav.ga} sur ses ${recentFav.n} derniers.`,
    });
  }
  if (xgFav != null) {
    forts.push({ title: "Buts attendus", body: `${fr(xgFav, foot ? 2 : 1)} ${foot ? "buts" : "points"} attendus pour ${name} au lieu du match.` });
  }
  const h2hWinsFav = fav === "home" ? dossier.h2hHome : dossier.h2hAway;
  if (h2hWinsFav >= 2 && h2hGames >= 3) {
    forts.push({ title: "Face-à-face favorable", body: `${name} a gagné ${h2hWinsFav} des ${h2hGames} dernières confrontations.` });
  }
  const ownAbs = fav === "home" ? homeAbs : awayAbs;
  const oppAbs = fav === "home" ? awayAbs : homeAbs;
  if (oppAbs.length) faibles.push({ title: "Absence chez l'adversaire", body: oppAbs.slice(0, 2).join(", ") });
  if (ownAbs.length) faibles.push({ title: `Absence côté ${name}`, body: ownAbs.slice(0, 2).join(", ") });
  const draws = (favSide.last || []).filter((game) => game.result === "D").length;
  if (draws >= 2) faibles.push({ title: "Des nuls récents", body: `${name} a ${draws} nuls dans sa série. La victoire sèche est écartée.` });
  if (h2hBlocks) faibles.push({ title: "Le face-à-face contredit", body: `${fixture[h2hFav].short} s'en sort mieux dans les confrontations.` });
  if (scorerOut(favSide)) faibles.push({ title: "Buteur absent", body: `Le meilleur buteur de ${name} est dans les absences.` });
  const done = (pick, why) => ({ pick, why, html: sheet(forts, faibles, why) });
  const line = fixture.odds?.spread;
  const handicap =
    fav === "home" && line < 0
      ? items.find((item) => item.code.startsWith("Handicap 1"))
      : fav === "away" && line > 0
        ? items.find((item) => item.code.startsWith("Handicap 2"))
        : null;
  const margins = (favSide.last || [])
    .filter((game) => game.result === "W" && Number.isFinite(game.gf) && Number.isFinite(game.ga))
    .map((game) => game.gf - game.ga);
  const margin = margins.length ? margins.reduce((sum, n) => sum + n, 0) / margins.length : 0;
  const over = items.find((item) => item.code.startsWith("Plus de"));
  const under = items.find((item) => item.code.startsWith("Moins de"));
  const mark = fixture.odds?.total;
  const totalClear = foot ? 0.4 : 6;

  if (lead >= 5 && gap != null && gap >= (foot ? 0.55 : 6) && !scorerOut(favSide)) {
    const deep = handicap && Math.abs(line) >= (foot ? 1 : 4);
    const covers = foot ? margin >= 1.5 && (dogSide.concededPg ?? 0) >= 1.15 : margin >= Math.abs(line || 99) * 0.8;
    if (deep && covers) {
      return done(handicap, `${name} marque nettement plus que ${other} n'encaisse, et gagne avec de l'écart. Je prends le handicap, pas la victoire sèche.`);
    }
    const win = by(fav === "home" ? "1" : "2");
    if (win && !h2hBlocks && gap >= (foot ? 0.75 : 8) && (favSide.concededPg ?? 99) <= (foot ? 1.1 : dogSide.scoredPg || 99) && draws < 2) {
      return done(win, `${name} est devant au classement, au lieu du match et en défense. Peu de nuls récents. Victoire sèche.`);
    }
    if (goalsPick) {
      return done(goalsPick, `${name} marque beaucoup. Je ne prends pas la victoire : le pari est qu'il inscrit au moins 2 buts.`);
    }
    const dc = by(fav === "home" ? "1X" : "X2");
    if (dc) {
      return done(
        dc,
        h2hBlocks
          ? `${name} a l'avantage au classement, mais ${fixture[h2hFav].short} gagne les confrontations. Je garde le nul.`
          : draws >= 2
          ? `${name} a l'avantage, mais ${draws} nuls sur les derniers matchs. Je garde le nul avec lui.`
          : `${name} a l'avantage, mais l'écart n'est pas assez propre pour enlever le nul.`,
      );
    }
  }
  if (scorerOut(favSide)) {
    const dc = by(fav === "home" ? "1X" : "X2") || by(fav === "home" ? "1" : "2");
    if (dc) return done(dc, `${name} a le meilleur dossier, mais son meilleur buteur est absent. Pas de victoire sèche.`);
  }
  if (exp && mark != null && over && exp.total >= mark + totalClear) {
    return done(over, `La ligne de total est à ${String(mark).replace(".", ",")}. Les moyennes des deux équipes sont au-dessus. Je prends le plus.`);
  }
  if (exp && mark != null && under && exp.total <= mark - totalClear) {
    return done(under, `La ligne de total est à ${String(mark).replace(".", ",")}. Les moyennes des deux équipes sont en dessous. Je prends le moins.`);
  }
  if (goalsPick && lead >= 3 && !scorerOut(favSide)) {
    return done(goalsPick, `${name} marque beaucoup. Je ne prends pas la victoire : le pari est qu'il inscrit au moins 2 buts.`);
  }
  if (lead >= 2) {
    const dc = by(fav === "home" ? "1X" : "X2") || by(fav === "home" ? "1" : "2");
    if (dc) return done(dc, `${name} est un peu devant, sans que les chiffres justifient la victoire sèche.`);
  }
  const draw = by("X");
  if (draw && foot && probs.draw >= 30) return done(draw, "Les deux dossiers se répondent, et le nul est une issue réelle.");
  const lean = by(probs.home >= probs.away ? "1X" : "X2") || by("12") || by("1");
  return done(lean, "Rien ne départage vraiment les deux. Je couvre le côté le moins faible.");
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
  const start = new Date(fixture.start);
  const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).format(start);
  if (parisDay(fixture.start) === state.date) return time;
  const day = new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "Europe/Paris" }).format(start);
  return `${day} ${time}`;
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

function slipKey() {
  return `v2|${state.date}|${state.sport}`;
}

function restoreSlip() {
  try {
    const saved = JSON.parse(localStorage.getItem("cadrage-slip-v2") || "null");
    if (saved?.key === slipKey() && saved.montante?.id) state.slip = saved;
  } catch {
    state.slip = null;
  }
}

function saveSlip(slip) {
  state.slip = slip;
  try {
    localStorage.setItem("cadrage-slip-v2", JSON.stringify(slip));
  } catch {
    /* le téléphone peut refuser le stockage */
  }
}
function comboCote(rows) {
  const nums = rows.map((row) => Number(row.pick.price));
  if (nums.some((n) => !Number.isFinite(n) || n <= 1)) return "";
  return nums.reduce((total, n) => total * n, 1).toFixed(2).replace(".", ",");
}

function ticket() {
  const pool = state.fixtures.filter((fixture) => fixture.status !== "post");
  const key = slipKey();
  if (state.slip?.key !== key) {
    if (!pool.length || pool.some((fixture) => !fixture.read)) {
      return `<article class="pick-card"><p class="league-name">Combiné et montante</p><p class="mean">Lecture des matchs. Après ça, ni le combiné ni la montante ne changent.</p></article>`;
    }
    const ready = pool
      .map((fixture) => {
        const read = analyse(fixture);
        return read.pick ? { fixture, pick: read.pick, text: read.text } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.pick.p - a.pick.p);
    if (!ready.length) return "";
    const montante = ready[0];
    const others = ready.filter((row) => row.fixture.id !== montante.fixture.id);
    const totalBet = (row) => row.pick.code.startsWith("Plus de") || row.pick.code.startsWith("Moins de");
    const abroad = (row) => row.fixture.slug === "usa.1";
    const serious = others.filter((row) => row.pick.p >= 62 && !totalBet(row));
    const homeSlate = serious.filter((row) => !abroad(row));
    const legs = (homeSlate.length >= 2 ? homeSlate : serious).slice(0, 3);
    if (legs.length < 2) {
      const fill = others.filter((row) => row.pick.p >= 58 && !legs.some((leg) => leg.fixture.id === row.fixture.id) && !abroad(row));
      legs.push(...fill.slice(0, 3 - legs.length));
    }
    const snap = (row) => ({
      id: row.fixture.id,
      league: row.fixture.league,
      home: row.fixture.home.name,
      away: row.fixture.away.name,
      homeLogo: row.fixture.home.logo,
      awayLogo: row.fixture.away.logo,
      homeShort: row.fixture.home.short,
      awayShort: row.fixture.away.short,
      when: when(row.fixture),
      line: `${sentence(row.pick)} · ${row.pick.p} %${cote(row.pick) ? ` · ${cote(row.pick)}` : ""}`,
      text: row.text || row.pick.mean || "",
      price: row.pick.price || "",
    });
    saveSlip({ key, montante: snap(montante), legs: legs.map(snap) });
  }
  const slip = state.slip;
  const live = new Map(state.fixtures.map((fixture) => [fixture.id, fixture]));
  const montanteNow = live.get(slip.montante.id);
  const clock = montanteNow && montanteNow.status !== "pre" ? `${montanteNow.home.score || 0} – ${montanteNow.away.score || 0}` : slip.montante.when;
  const montanteState = montanteNow?.status === "post" ? "Terminé" : slip.montante.league;
  const montanteCard = `<article class="pick-card">
      <p class="league-name">Montante · figée pour la journée</p>
      <div class="versus">
        <div class="club">${crest({ logo: slip.montante.homeLogo, short: slip.montante.homeShort })}<span>${esc(slip.montante.home)}</span></div>
        <div class="kick${montanteNow?.status === "in" ? " live" : ""}"><strong>${esc(clock)}</strong><span>${esc(montanteState)}</span></div>
        <div class="club">${crest({ logo: slip.montante.awayLogo, short: slip.montante.awayShort })}<span>${esc(slip.montante.away)}</span></div>
      </div>
      <p class="stake">${esc(slip.montante.line)}</p>
      <button type="button" class="fold" data-id="${esc(slip.montante.id)}">${state.selected === slip.montante.id ? "Réduire" : "Développer"}</button>
      ${state.selected === slip.montante.id ? (montanteNow?.dossier?.ready ? analyse(montanteNow).html : `<p class="mean">${esc(slip.montante.text)}</p>`) : ""}
    </article>`;
  if (!slip.legs?.length) return montanteCard;
  const lines = slip.legs
    .map((leg) => {
      const now = live.get(leg.id);
      const mark = !now || now.status === "pre" ? leg.when : now.status === "post" ? `${now.home.score || 0}-${now.away.score || 0} · Terminé` : `${now.home.score || 0}-${now.away.score || 0} · Direct`;
      return `<p><span>${esc(mark)} · ${esc(leg.home)} – ${esc(leg.away)}</span><strong>${esc(leg.line)}</strong></p>`;
    })
    .join("");
  const price = comboCote(slip.legs.map((leg) => ({ pick: { price: leg.price } })));
  return `<article class="pick-card">
      <p class="league-name">Combiné du jour · ${slip.legs.length} sélections</p>
      <div class="legs">${lines}</div>
      <p class="stake">${price ? `Cote combinée ${esc(price)}` : "Cote combinée pas encore disponible"}</p>
    </article>${montanteCard}`;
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

function renderLive() {
  const rows = state.fixtures.filter((fixture) => {
    if (fixture.status !== "in") return false;
    if (state.league !== "all" && fixture.slug !== state.league) return false;
    if (state.query && !`${fixture.home.name} ${fixture.away.name}`.toLowerCase().includes(state.query)) return false;
    return Boolean(liveIdea(fixture));
  });
  const countEl = document.querySelector("#pick-count");
  if (countEl) countEl.textContent = String(rows.length);
  if (!rows.length) {
    listEl.innerHTML = "";
    return;
  }
  listEl.innerHTML = rows
    .map((fixture) => {
      const idea = liveIdea(fixture);
      const open = state.selected === fixture.id;
      return `<article class="pick-card">
        <p class="league-name">${esc(fixture.league)}</p>
        <div class="versus">
          <div class="club">${crest(fixture.home)}<span>${esc(fixture.home.name)}</span></div>
          <div class="kick live"><strong>${esc(fixture.home.score || 0)} – ${esc(fixture.away.score || 0)}</strong><span>${esc(fixture.statusText || "Direct")}</span></div>
          <div class="club">${crest(fixture.away)}<span>${esc(fixture.away.name)}</span></div>
        </div>
        <p class="stake">${esc(idea.line)}</p>
        <button type="button" class="fold" data-id="${esc(fixture.id)}">${open ? "Réduire" : "Développer"}</button>
        ${open ? `<p class="mean">${esc(idea.text)}</p>` : ""}
      </article>`;
    })
    .join("");
  listEl.querySelectorAll(".fold").forEach((button) => {
    button.addEventListener("click", () => {
      state.selected = state.selected === button.dataset.id ? null : button.dataset.id;
      renderList();
    });
  });
}

function crest(club) {
  if (club.logo) return `<img src="${esc(club.logo)}" alt="" />`;
  return `<span class="fallback">${esc((club.short || "?").slice(0, 3))}</span>`;
}

function renderList() {
  const head = document.querySelector(".section-head h2");
  if (head) head.textContent = state.live ? "Live" : "Picks prêts maintenant";
  if (state.live) {
    renderLive();
    return;
  }
  const rows = visible().slice().sort((a, b) => a.start.localeCompare(b.start));
  const countEl = document.querySelector("#pick-count");
  if (countEl) countEl.textContent = String(rows.length);
  if (!rows.length) {
    listEl.innerHTML = `<p class="empty">Rien à prendre pour ce jour.</p>`;
    return;
  }
  listEl.innerHTML = ticket() + rows
    .map((fixture) => {
      const read = analyse(fixture);
      const pick = read.pick;
      const line = pick ? `${sentence(pick)} · ${pick.p} %` : read.text;
      const price = pick ? cote(pick) : "";
      const open = state.selected === fixture.id;
      const detail = open ? `${read.html || (read.text ? `<p class="mean">${esc(read.text)}</p>` : "")}${pick ? extraOdds(fixture, [pick]) : ""}` : "";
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
        <button type="button" class="take">${esc(line)}${price ? ` · ${esc(price)}` : ""}</button>
        <button type="button" class="fold" data-id="${esc(fixture.id)}">${open ? "Réduire" : "Développer"}</button>
        ${detail}
      </article>`;
    })
    .join("");
  listEl.querySelectorAll(".fold").forEach((button) => {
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
