import { writeFileSync } from "node:fs";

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

function parisToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shift(date, days) {
  const base = new Date(`${date}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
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
  const spread = num(row.spread);
  const overOdds = num(row.overOdds ?? dig(row, "total.over.close.odds"));
  const underOdds = num(row.underOdds ?? dig(row, "total.under.close.odds"));
  const homeSpreadOdds = num(dig(row, "homeTeamOdds.spreadOdds"));
  const awaySpreadOdds = num(dig(row, "awayTeamOdds.spreadOdds"));
  if (homeMl == null && awayMl == null && total == null) return null;
  return { homeMl, awayMl, drawMl, total, spread, overOdds, underOdds, homeSpreadOdds, awaySpreadOdds };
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
        statusText: status === "post" ? "Terminé" : status === "in" ? type.shortDetail || "Direct" : "",
        home,
        away,
        odds: oddsOf(comp.odds),
        oddsChecked: true,
      },
    ];
  });
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

async function pool(items, size, worker) {
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const item = items[cursor++];
      await worker(item);
    }
  }
  await Promise.all(Array.from({ length: size }, run));
}

const today = parisToday();
const dates = [-1, 0, 1, 2].map((offset) => shift(today, offset));
const days = {};

for (const date of dates) {
  days[date] = { football: [], basketball: [] };
  const ymd = date.replaceAll("-", "");
  for (const sport of ["football", "basketball"]) {
    const path = sport === "football" ? "soccer" : "basketball";
    const boards = await Promise.all(
      LEAGUES[sport].map(async ([slug, name]) => {
        const payload = await getJson(
          `https://site.api.espn.com/apis/site/v2/sports/${path}/${slug}/scoreboard?dates=${ymd}`,
        );
        return payload ? parseBoard(payload, sport, slug, name) : [];
      }),
    );
    const fixtures = boards.flat().sort((a, b) => a.start.localeCompare(b.start));
    await pool(
      fixtures.filter((fixture) => !fixture.odds),
      6,
      async (fixture) => {
        const payload = await getJson(
          `https://site.api.espn.com/apis/site/v2/sports/${path}/${fixture.slug}/summary?event=${fixture.id}`,
        );
        fixture.odds = oddsOf(payload?.pickcenter) || oddsOf(payload?.odds);
      },
    );
    days[date][sport] = fixtures;
    console.log(date, sport, fixtures.length, "avec cote", fixtures.filter((f) => f.odds).length);
  }
}

writeFileSync(
  new URL("../fixtures.json", import.meta.url),
  JSON.stringify({ generated: new Date().toISOString(), days }),
);
console.log("écrit fixtures.json");
