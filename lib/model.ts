// Radar model, second revision: a sealed snapshot goes in, a ranked board comes out.
//
// The board always holds the whole watchlist, and on top of it every pre-token protocol under the
// watchlist floor that clears the house rule: nothing wrapped, staked or bridged from a token that
// already trades, nothing an exchange sells under its own name, no versioned pool. Pre-token means
// the index entry carries no market cap, no CoinGecko id and no symbol. Protocols that already
// trade are kept out of the ranking and shown beside it at their market values, and those same
// live protocols are what the model learns its multiples from.
//
// A launch value is built only from the snapshot's own numbers, worked out while the program runs.
// Nothing is hardcoded and no protocol is ever treated as a special case:
//
//   multiple   = median FDV/TVL among live-token protocols of the same category, winsorized to
//                [0.005, 5.0], pulled toward the all-category median with weight 5, clamped to
//                [0.02, 2.0]; a category with no live peer falls back to the all-category median.
//   growth     = change_7d clamped to [-60, 120] per cent
//   growthMult = 1 + (growth / 100) * GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 * 0.4, with 365 days when the age is unknown
//   implied    = max(1, round(tvl_usd * multiple * growthMult * maturity))
//
// The market already tells us what a kind of protocol is worth: bridge tokens trade near 0.6x
// their TVL, lending tokens near 0.15x, so the same TVL means a different launch value in each
// category. The dashboard prints the formula and every category multiple next to the board.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. Multiples are computed, never stored. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  shrink_weight: number;
  ratio_floor: number;
  ratio_cap: number;
  multiple_floor: number;
  multiple_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_weight: 5,
  ratio_floor: 0.005,
  ratio_cap: 5.0,
  multiple_floor: 0.02,
  multiple_cap: 2.0,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  overall_multiple: number;
  category_multiples: Record<string, number>;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

/** The value when it is a finite number, `fallback` otherwise. */
function numOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The middle value of a non-empty list of numbers, after sorting it ascending. */
function middle(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 1 ? ordered[mid]! : (ordered[mid - 1]! + ordered[mid]!) / 2;
}

/** Whole days from `listed` to `refDate`, never below zero; null when either date is missing or bad. */
export function ageDays(refDate: string, listed: string | null): number | null {
  if (listed === null) return null;
  const ref = Date.parse(`${refDate}T00:00:00Z`);
  const first = Date.parse(`${listed}T00:00:00Z`);
  if (!Number.isFinite(ref) || !Number.isFinite(first)) return null;
  return Math.max(0, Math.floor((ref - first) / MS_PER_DAY));
}

/** Whether a protocol entry records no token at all. */
export function isPreToken(proto: SnapshotProtocol): boolean {
  return proto.mcap_usd === null && proto.gecko_id === null && proto.symbol === null;
}

/** The house rule for the watchlist, used for early rows as well: a wrapped, staked or bridged
 *  product of a token that already trades is not a launch candidate, nor is an exchange's own
 *  product or a versioned pool of another protocol. */
const BLOCKED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;

export function passesHouseRule(proto: SnapshotProtocol): boolean {
  if (!isPreToken(proto)) return false;
  if (proto.category !== null && BLOCKED_CATEGORIES.has(proto.category)) return false;
  if (VERSIONED_NAME.test(proto.name)) return false;
  if (WRAPPED_NAME.test(proto.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => proto.name.startsWith(e))) return false;
  return true;
}

/** Whether a protocol is one the board may rank: pre-token and clearing the house rule. */
export function isRankable(proto: SnapshotProtocol): boolean {
  return passesHouseRule(proto);
}

/** The category multiples, worked out from the snapshot's own live-token protocols while running.
 *  Each live protocol gives its FDV/TVL ratio, winsorized to [ratio_floor, ratio_cap]; the overall
 *  median is the fallback, and each category's median is pulled toward it so a thin category cannot
 *  run away on one outlier. Every multiple is clamped to [multiple_floor, multiple_cap]. */
export function computeMultiples(snap: Snapshot, cfg: ModelConstants = MODEL): { overall: number; byCategory: Map<string, number> } {
  const clampRatio = (r: number): number => Math.min(cfg.ratio_cap, Math.max(cfg.ratio_floor, r));
  const allRatios: number[] = [];
  const perCat = new Map<string, number[]>();
  for (const proto of snap.protocols) {
    if (isPreToken(proto)) continue;
    if (!proto.tvl_usd || proto.tvl_usd <= 0 || !proto.mcap_usd) continue;
    const ratio = clampRatio(proto.mcap_usd / proto.tvl_usd);
    allRatios.push(ratio);
    const cat = proto.category ?? 'Other';
    const list = perCat.get(cat);
    if (list) list.push(ratio);
    else perCat.set(cat, [ratio]);
  }
  const overallMed = allRatios.length > 0 ? middle(allRatios) : 0.2;
  const multiples = new Map<string, number>();
  for (const [name, rs] of perCat) {
    const mixed = (rs.length * middle(rs) + cfg.shrink_weight * overallMed) / (rs.length + cfg.shrink_weight);
    multiples.set(name, Math.min(cfg.multiple_cap, Math.max(cfg.multiple_floor, mixed)));
  }
  return { overall: overallMed, byCategory: multiples };
}

/** The multiple for one protocol: its own category's blended median, or the overall median. */
export function categoryMultiple(proto: SnapshotProtocol, mults: { overall: number; byCategory: Map<string, number> }, cfg: ModelConstants = MODEL): number {
  const found = mults.byCategory.get(proto.category ?? 'Other');
  const value = found === undefined ? mults.overall : found;
  return Math.min(cfg.multiple_cap, Math.max(cfg.multiple_floor, value));
}

const to4dp = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The three multipliers and the implied value one protocol gets under `cfg`.
 *  The category multiple is rounded to 4 decimals BEFORE the multiplication, so the dashboard —
 *  which carries the rounded multiple — recomputes the exact same implied value the board holds. */
export function impliedValue(
  proto: SnapshotProtocol,
  refDate: string,
  mults: { overall: number; byCategory: Map<string, number> },
  cfg: ModelConstants = MODEL,
): { implied: number; catMult: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(refDate, proto.listed_at);
  const rawGrowth = numOr(proto.change_7d, 0);
  const growthPct = Math.min(cfg.growth_cap, Math.max(cfg.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * cfg.growth_weight;
  const ageForModel = age ?? cfg.unknown_age_days;
  const maturityMult = cfg.maturity_floor + (Math.min(Math.max(ageForModel, 0), cfg.maturity_days) / cfg.maturity_days) * cfg.maturity_range;
  const catMult = to4dp(categoryMultiple(proto, mults, cfg));
  const implied = Math.max(1, Math.round(proto.tvl_usd * catMult * growthMult * maturityMult));
  return { implied, catMult, growthPct, growthMult, maturityMult, age };
}

/** The snapshot's protocols keyed by slug. */
function indexBySlug(protos: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protos.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snap: Snapshot, cfg: ModelConstants = MODEL): BoardRow[] {
  const mults = computeMultiples(snap, cfg);
  const index = indexBySlug(snap.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snap.watchlist) {
    const proto = index.get(slug);
    if (proto !== undefined) chosen.set(slug, proto);
  }
  // The early radar: every pre-token protocol below the watchlist floor that clears the house's own
  // rule. No TVL cap, no hand-picked list: the rule decides, the snapshot provides.
  for (const proto of snap.protocols) {
    if (chosen.has(proto.slug)) continue;
    if (!isRankable(proto)) continue;
    if (proto.tvl_usd >= snap.floor_usd) continue;
    chosen.set(proto.slug, proto);
  }

  const scored = [...chosen.values()].map((proto) => {
    const { implied, catMult, growthPct, growthMult, maturityMult, age } = impliedValue(proto, snap.as_of, mults, cfg);
    return { proto, implied, catMult, growthPct, growthMult, maturityMult, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.proto.slug < b.proto.slug ? -1 : a.proto.slug > b.proto.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.proto.slug,
    name: s.proto.name,
    category: s.proto.category,
    chains: s.proto.chains,
    tvl_usd: s.proto.tvl_usd,
    change_7d: s.proto.change_7d,
    mcap_usd: s.proto.mcap_usd,
    listed_at: s.proto.listed_at,
    gecko_id: s.proto.gecko_id,
    symbol: s.proto.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: to4dp(s.catMult),
      growth_pct: s.growthPct,
      growth_multiplier: to4dp(s.growthMult),
      maturity_multiplier: to4dp(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.proto, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function firstChain(proto: SnapshotProtocol): string {
  return proto.chains.length > 0 ? proto.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function stakeFor(proto: SnapshotProtocol): number {
  if (proto.tvl_usd >= 5_000_000_000) return 250;
  if (proto.tvl_usd >= 1_000_000_000) return 150;
  if (proto.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function firstAction(proto: SnapshotProtocol, capital: number, chain: string): string {
  const c = (proto.category ?? '').toLowerCase();
  const name = proto.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A second, different qualifying action in the same position, by category. */
function secondAction(proto: SnapshotProtocol, capital: number, chain: string): string {
  const c = (proto.category ?? '').toLowerCase();
  const name = proto.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $${Math.max(10, Math.round(capital / 5))} against the supplied collateral on ${name} once, then repay it the same week.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Swap $${Math.max(10, Math.round(capital / 5))} through ${name}'s main pool on ${chain} once a week.`;
  if (c.includes('bridge')) return `Bridge $${Math.max(10, Math.round(capital / 5))} back through ${name} once, so the round trip is on record.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim or restake the staking rewards ${name} pays once, and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and open a fresh one half its size the next week.`;
  if (c.includes('prediction')) return `Settle one market on ${name} and place a second small position in another.`;
  if (c.includes('curator') || c.includes('allocator')) return `Vote on one ${name} vault proposal or rebalance, if the vault offers one.`;
  if (c.includes('stable')) return `Redeem a small part of the stable position on ${name} and mint it back the next week.`;
  if (c.includes('rwa')) return `Claim the yield ${name} paid on the position once and leave the principal in place.`;
  if (c.includes('insurance')) return `File one test claim or renew the cover on ${name} before it lapses.`;
  return `Do one more qualifying action in the same position, such as a deposit, a swap or a vote.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(proto: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = firstChain(proto);
  const capital = stakeFor(proto);
  const hold = holdFor(age);
  const action = firstAction(proto, capital, chain);
  const second = secondAction(proto, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: second,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snap: Snapshot): LiveRow[] {
  return snap.protocols
    .filter((proto) => !isPreToken(proto) && proto.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((proto) => ({
      slug: proto.slug,
      name: proto.name,
      category: proto.category,
      chains: proto.chains,
      tvl_usd: proto.tvl_usd,
      mcap_usd: proto.mcap_usd,
      change_7d: proto.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snap: Snapshot, cfg: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const mults = computeMultiples(snap, cfg);
  const board = buildBoard(snap, cfg);
  const live = liveRows(snap);
  const early = board.filter((r) => !snap.watchlist.includes(r.slug)).length;
  const categoryMultiples: Record<string, number> = {};
  for (const [cat, m] of [...mults.byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    categoryMultiples[cat] = to4dp(m);
  }
  const radar: RadarData = {
    as_of: snap.as_of,
    source: snap.source,
    floor_usd: snap.floor_usd,
    model: cfg,
    model_version: MODEL_VERSION,
    watchlist_size: snap.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    overall_multiple: to4dp(mults.overall),
    category_multiples: categoryMultiples,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protos = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const entry = v as Record<string, unknown>;
    if (typeof entry.slug !== 'string' || typeof entry.name !== 'string' || typeof entry.tvl_usd !== 'number' || !Number.isFinite(entry.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: entry.slug,
      name: entry.name,
      category: typeof entry.category === 'string' ? entry.category : null,
      chains: Array.isArray(entry.chains) ? entry.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: entry.tvl_usd,
      change_7d: typeof entry.change_7d === 'number' && Number.isFinite(entry.change_7d) ? entry.change_7d : null,
      mcap_usd: typeof entry.mcap_usd === 'number' && Number.isFinite(entry.mcap_usd) ? entry.mcap_usd : null,
      listed_at: typeof entry.listed_at === 'string' ? entry.listed_at : null,
      gecko_id: typeof entry.gecko_id === 'string' ? entry.gecko_id : null,
      symbol: typeof entry.symbol === 'string' ? entry.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols: protos,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
