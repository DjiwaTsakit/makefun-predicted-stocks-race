// Cilacap Steady Equities — live bot for make.fun predicted-stocks-race-01.
//
// Objective: maximize annualized MPPM(gamma=10) over the NYSE trading-day
// splits on predicted.gg paper markets. Gamma=10 taxes variance at
// (gamma/2)*sigma^2 and paid places must beat cash (MPPM > 0), so this bot
// trades a diversified ETF basket at capped gross exposure, stops out at
// -0.30% portfolio PnL, locks profit by flattening at +0.25%, and is flat
// well before the close — no overnight gap into the Dec 23 PCE print, which
// lands after this race's deadline anyway.
//
// Market read at build time (2026-12-22 ~05:00 UTC): S&P 500 closed Monday
// at 7,349.16 (+0.66%), a fourth straight gain into the holiday-shortened
// Christmas week (Santa Claus rally window), Dow 49,799.83 near 50,000,
// Nasdaq +0.52%. Overnight futures were mixed-to-slightly-green (S&P +0.10%,
// Dow +0.25%, Nasdaq-100 -0.12%), spot pinned near the 7,345 call wall with
// 7,400 the level to clear, 10-year yield capped near 5.02%, and Tuesday's
// only scheduled catalyst consumer confidence at 10:00 ET. Translation:
// trend up but extended into resistance — long bias, small size, diversified
// across index/defensive/gold ETFs rather than single-name lottery tickets.
//
// The race window (2026-12-21T21:14Z to 2026-12-23T03:44Z) contains exactly
// one regular NYSE session: 2026-12-22 14:30-21:00 UTC. The bot only trades
// 14:35-20:45 UTC that day and flattens by 20:45 UTC.
//
// Data: Yahoo Finance chart API for intraday closes (predicted.gg serves no
// quotes by design), with REFERENCE_PRICES as a manual override. Orders:
// POST /v1/orders, asset_class "stock", every race order tagged
// client_order_id "mf1.<commit8>.<n>" with a persisted sequence number.
//
// Env: CT_API_KEY (required, never committed), RACE_COMMIT8 (required),
// PREDICTED_API_URL / CT_API_URL, BOT_STATE, POLL_INTERVAL_SEC (default 300),
// ONCE=1 (single cycle), FLATTEN=1 (sell everything and exit),
// FORCE_SESSION=1 (ignore the session guard, for testing the plumbing).

import { existsSync, readFileSync, writeFileSync } from "node:fs";

const API = (process.env.PREDICTED_API_URL || process.env.CT_API_URL || "https://api.predicted.gg").replace(/\/+$/, "");
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || "").toLowerCase();
const STATE_PATH = process.env.BOT_STATE || new URL("./bot-state.json", import.meta.url).pathname;
const POLL_SEC = Math.max(60, Number(process.env.POLL_INTERVAL_SEC || 300));
const SESSION_OPEN = Date.parse("2026-12-22T14:35:00Z");
const TIME_EXIT = Date.parse("2026-12-22T20:45:00Z");
const START_EQUITY = 100000;
const STOP_PCT = -0.003;
const LOCK_PCT = 0.0025;
const MIN_TRADE_USD = 250; // ignore dust rebalances; every fill should count

// Diversified ETF basket: broad market, growth, blue chips, small caps,
// gold ballast, and two defensive sectors. Caps sum to the 32% gross cap.
const UNIVERSE = [
  { symbol: "SPY", cap: 0.09 },
  { symbol: "QQQ", cap: 0.07 },
  { symbol: "DIA", cap: 0.05 },
  { symbol: "IWM", cap: 0.04 },
  { symbol: "GLD", cap: 0.04 },
  { symbol: "XLV", cap: 0.03 },
  { symbol: "XLP", cap: 0.03 },
];
const GROSS_CAP = 0.32;
const DEFENSIVE_GROSS = 0.14; // if SPY intraday trend rolls over

if (!KEY) throw new Error("CT_API_KEY is required");
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error("RACE_COMMIT8 must be 8 hex chars of the submitted commit");

function loadState() {
  if (existsSync(STATE_PATH)) {
    try { return JSON.parse(readFileSync(STATE_PATH, "utf8")); } catch { /* fall through */ }
  }
  return { seq: 0, done: false };
}
function saveState(s) { writeFileSync(STATE_PATH, JSON.stringify(s, null, 2)); }
const state = loadState();

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${KEY}`, ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function referencePrices() {
  const out = new Map();
  for (const pair of (process.env.REFERENCE_PRICES || "").split(",")) {
    const [sym, val] = pair.split("=");
    const n = Number(val);
    if (sym && Number.isFinite(n) && n > 0) out.set(sym.trim(), n);
  }
  return out;
}

// Intraday 5-minute closes plus previous close from Yahoo's chart API.
async function yahooIntraday(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=1d&includePrePost=false`;
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status} ${symbol}`);
  const doc = await res.json();
  const result = doc.chart?.result?.[0];
  if (!result) throw new Error(`Yahoo no data ${symbol}`);
  const closes = (result.indicators?.quote?.[0]?.close || []).filter((x) => Number.isFinite(x));
  const prevClose = result.meta?.chartPreviousClose ?? result.meta?.previousClose;
  if (!closes.length) throw new Error(`Yahoo empty closes ${symbol}`);
  return { closes, prevClose, last: closes[closes.length - 1] };
}

const pct = (a, b) => a / b - 1;
function stdev(xs) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

async function placeOrder(order) {
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  saveState(state);
  const accepted = await api("/v1/orders", {
    method: "POST",
    body: JSON.stringify({ client_order_id: clientOrderId, asset_class: "stock", time_in_force: "gtc", ...order }),
  });
  const o = accepted.order || {};
  console.log(`${new Date().toISOString()} ${order.side} ${order.symbol} ${order.notional ? "$" + order.notional : order.qty} id=${clientOrderId} status=${o.status} fill=${o.filled_qty ?? "?"}@${o.avg_fill_price ?? "?"}`);
  return accepted;
}

async function flatten(reason) {
  const pos = await api("/v1/positions");
  for (const p of pos.items || []) {
    const qty = Number(p.qty);
    if (!(qty > 0)) continue;
    await placeOrder({ symbol: p.symbol, side: "sell", type: "market", qty: String(p.qty) });
  }
  console.log(`flattened (${reason})`);
}

async function cycle() {
  const now = Date.now();
  const account = await api("/v1/account");
  const equity = Number(account.equity);
  const pnlPct = pct(equity, START_EQUITY);
  console.log(`${new Date().toISOString()} equity=${equity.toFixed(2)} pnl=${(pnlPct * 100).toFixed(3)}% fees=${account.fees_total}`);

  if (process.env.FLATTEN === "1") { await flatten("manual"); state.done = true; saveState(state); return; }
  if (state.done) { console.log("done flag set; not trading"); return; }
  if (now >= TIME_EXIT) { await flatten("time exit"); state.done = true; saveState(state); return; }
  if (pnlPct <= STOP_PCT) { await flatten("portfolio stop"); state.done = true; saveState(state); return; }
  if (pnlPct >= LOCK_PCT) { await flatten("take-profit lock"); state.done = true; saveState(state); return; }
  if (now < SESSION_OPEN && process.env.FORCE_SESSION !== "1") {
    console.log(`before session open ${new Date(SESSION_OPEN).toISOString()}; waiting`);
    return;
  }

  const refs = referencePrices();
  const scored = [];
  for (const u of UNIVERSE) {
    let last, dayRet = 0, trend = 0, vol = 0.001;
    try {
      const d = await yahooIntraday(u.symbol);
      last = d.last;
      dayRet = d.prevClose ? pct(last, d.prevClose) : 0;
      const lookback = Math.min(12, d.closes.length - 1); // ~1 hour of 5m bars
      trend = lookback > 0 ? pct(last, d.closes[d.closes.length - 1 - lookback]) : 0;
      const rets = [];
      for (let i = 1; i < d.closes.length; i++) rets.push(pct(d.closes[i], d.closes[i - 1]));
      vol = rets.length > 2 ? stdev(rets) : 0.001;
    } catch (err) {
      if (!refs.has(u.symbol)) throw err;
      last = refs.get(u.symbol);
      console.log(`  ${u.symbol} using REFERENCE_PRICES ${last} (${err.message})`);
    }
    // Score: day return and last-hour trend, taxed by intraday vol.
    const score = 1.5 * dayRet + 2.0 * trend - 2.0 * vol;
    scored.push({ ...u, last, dayRet, trend, vol, score });
    console.log(`  ${u.symbol} px=${last} day=${(dayRet * 100).toFixed(2)}% trend1h=${(trend * 100).toFixed(2)}% vol=${(vol * 100).toFixed(3)}% score=${score.toFixed(4)}`);
  }

  // Regime from SPY: if the broad market is down on the day and still
  // falling intraday, cut gross hard — gamma=10 does not pay for heroics.
  const spy = scored.find((s) => s.symbol === "SPY");
  const riskOff = spy.dayRet < -0.003 && spy.trend < 0;
  const grossCap = riskOff ? DEFENSIVE_GROSS : GROSS_CAP;
  console.log(`regime riskOff=${riskOff} grossCap=${grossCap}`);

  const picks = [...scored].sort((a, b) => b.score - a.score).slice(0, 6);
  const minScore = Math.min(...picks.map((p) => p.score));
  const raw = picks.map((p) => (p.score - minScore + 0.002) / Math.max(p.vol, 0.0005));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  let weights = picks.map((p, i) => Math.min(p.cap, (grossCap * raw[i]) / rawSum));
  const gross = weights.reduce((a, b) => a + b, 0);
  if (gross > grossCap) weights = weights.map((w) => (w * grossCap) / gross);

  const pos = await api("/v1/positions");
  const held = new Map((pos.items || []).map((p) => [p.symbol, Number(p.qty)]));
  const targets = new Map(picks.map((p, i) => [p.symbol, weights[i] * equity]));

  for (const [symbol, qty] of held) {
    if (qty <= 0) continue;
    const px = scored.find((s) => s.symbol === symbol)?.last;
    if (!px) continue;
    const excess = qty * px - (targets.get(symbol) || 0);
    if (excess > MIN_TRADE_USD) {
      await placeOrder({ symbol, side: "sell", type: "market", qty: Math.min(qty, excess / px).toFixed(6) });
    }
  }
  for (const [symbol, target] of targets) {
    const px = scored.find((s) => s.symbol === symbol).last;
    const delta = target - (held.get(symbol) || 0) * px;
    if (delta > MIN_TRADE_USD) {
      await placeOrder({ symbol, side: "buy", type: "market", notional: delta.toFixed(2) });
    }
  }
}

async function main() {
  console.log(`Cilacap Steady Equities bot commit8=${COMMIT8} poll=${POLL_SEC}s state=${STATE_PATH}`);
  while (true) {
    try { await cycle(); } catch (err) { console.error(`${new Date().toISOString()} cycle error: ${err.message}`); }
    if (process.env.ONCE === "1" || state.done) break;
    await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
  }
}
main().catch((err) => { console.error(err.message); process.exit(1); });
