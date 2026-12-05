// Token launch radar: the valuation model and farm-plan writer.
//
// The model prices a launch that has not happened. For every protocol in the
// snapshot that records no token and is not a wrapped, staked or bridged
// product of one that trades, it asks what the token would be worth if the
// protocol's record stayed exactly as it is:
//
//   implied value = TVL x category multiple x momentum x seasoning x breadth
//
// - category multiple: the median market-cap/TVL ratio of the snapshot's own
//   tokenised protocols in the same category, shrunk toward the all-market
//   median when the comp set is thin, so no multiple rests on one or two names.
// - momentum: the protocol's 7-day TVL change, clamped, worth at most +/-15%.
// - seasoning: how long DefiLlama has tracked it with no token; a longer
//   record earns up to +15%, a brand-new listing starts at a 15% discount.
// - breadth: one factor point and a half per extra chain, capped, because a
//   launch distributes better where the users already are.
//
// Nothing here names a protocol: every figure is derived from the snapshot's
// own rows at run time, so the same program re-prices any future snapshot.

export interface Protocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  // Extra keys the gate allows: the dashboard's copy of the row's workings.
  category: string | null;
  tvl_usd: number;
  change_7d: number | null;
  chains: string[];
  listed_at: string | null;
  on_watchlist: boolean;
  multiple: number;
  momentum: number;
  seasoning: number;
  breadth: number;
  comp_count: number;
  farm_score: number;
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  universe: number;
  tokenised: number;
  candidates: number;
  watchlist_size: number;
  total_implied_usd: number;
  median_multiple: number;
  rows: BoardRow[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

const NOT_A_LAUNCH = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** True when the protocol records no token of its own yet. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * True when a pre-token protocol is a plausible launch candidate rather than
 * a wrapped, staked or bridged product of a token that already trades: the
 * same reading the house's watchlist rule makes, applied at every size.
 */
export function isLaunchCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && NOT_A_LAUNCH.has(p.category)) return false;
  if (VERSION_TAIL.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name === x || p.name.startsWith(`${x} `))) return false;
  return true;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Categories whose tokenised peers price a category that has none of its own. */
const COMP_GROUPS: Record<string, string[]> = {
  'Risk Curators': ['Yield', 'Yield Aggregator', 'Lending'],
  'Onchain Capital Allocator': ['Yield', 'Yield Aggregator', 'Lending'],
  'Leveraged Farming': ['Yield', 'Yield Aggregator'],
  'Yield Farming': ['Yield', 'Yield Aggregator'],
  'Options': ['Derivatives'],
  'Perps': ['Derivatives', 'Dexs'],
  'Algo-Stables': ['CDP'],
  'Stablecoin Issuer': ['CDP'],
  'NFT Lending': ['Lending'],
  'Uncollateralized Lending': ['Lending'],
  'Cross Chain Bridge': ['Bridge'],
  'Liquidity Manager': ['Yield', 'Dexs'],
  'Farm': ['Yield'],
  'Launchpad': ['Dexs'],
  'Prediction Market': ['Derivatives'],
  'Gaming': ['Launchpad', 'NFT Marketplace'],
  'NFT Marketplace': ['Launchpad'],
  'Payments': ['CEX'],
  'Chain': ['Infrastructure'],
  'Infrastructure': ['Chain'],
};

/**
 * The category multiple table: for each category, the median mcap/TVL of the
 * snapshot's tokenised protocols in it, shrunk toward the market median by
 * comp_count / (comp_count + 6) and clamped to [0.03, 2.5]. Categories with
 * no tokenised peers borrow their comp group's table entry; the last resort
 * is the market median.
 *
 * Comp hygiene, because DefiLlama's record has stubs: a comp must carry at
 * least $5M of market cap on at least $25M of TVL (a real token priced
 * against a $6M stub of TVL is a data artifact, not a valuation), and every
 * ratio is winsorised to [0.02, 4] before the median, so one legacy stub
 * (an old version's leftover TVL under a live token) cannot price a launch.
 */
export function categoryMultiples(snapshot: Snapshot): { table: Map<string, { multiple: number; comps: number }>; market: number } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd < 5_000_000 || p.tvl_usd < 25_000_000) continue;
    const ratio = Math.max(0.02, Math.min(4, p.mcap_usd / p.tvl_usd));
    all.push(ratio);
    const key = p.category ?? '(none)';
    const list = ratios.get(key) ?? [];
    list.push(ratio);
    ratios.set(key, list);
  }
  const market = median(all);
  const clampMultiple = (v: number) => Math.max(0.03, Math.min(2.5, v));
  const raw = new Map<string, { multiple: number; comps: number }>();
  for (const [key, list] of ratios) {
    const shrunk = (median(list) * list.length + market * 6) / (list.length + 6);
    raw.set(key, { multiple: clampMultiple(shrunk), comps: list.length });
  }
  const table = new Map<string, { multiple: number; comps: number }>();
  const categories = new Set(snapshot.protocols.map((p) => p.category ?? '(none)'));
  for (const category of categories) {
    const own = raw.get(category);
    if (own !== undefined) {
      table.set(category, own);
      continue;
    }
    const group = COMP_GROUPS[category] ?? [];
    let best: { multiple: number; comps: number } | undefined;
    for (const member of group) {
      const entry = raw.get(member);
      if (entry !== undefined && (best === undefined || entry.comps > best.comps)) best = entry;
    }
    table.set(category, best ?? { multiple: market, comps: 0 });
  }
  return { table, market };
}

const DAY_MS = 86_400_000;

function daysBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
}

export interface Priced {
  row: Omit<BoardRow, 'rank' | 'farm_steps'>;
  daysListed: number;
}

/** Price one candidate protocol. Pure arithmetic on the snapshot's figures. */
export function priceProtocol(
  p: Protocol,
  asOf: string,
  multiples: Map<string, { multiple: number; comps: number }>,
  market: number,
  onWatchlist: boolean,
): Priced {
  const entry = multiples.get(p.category ?? '(none)') ?? { multiple: market, comps: 0 };
  const change = p.change_7d ?? 0;
  const momentum = 1 + Math.max(-25, Math.min(25, change)) * 0.006;
  const days = p.listed_at === null ? -1 : daysBetween(p.listed_at, asOf);
  const seasoning = days < 0 ? 0.95 : 0.85 + 0.3 * (1 - Math.exp(-days / 600));
  const breadth = 1 + 0.015 * Math.min(Math.max(p.chains.length - 1, 0), 12);
  const implied = Math.max(1, Math.round(p.tvl_usd * entry.multiple * momentum * seasoning * breadth));
  // Farm score is a display aid, not the rank: implied value per unit of
  // effort, tilted toward seasoned, growing, watchlist-sized protocols.
  const effort = p.tvl_usd >= 50_000_000 ? 1 : p.tvl_usd >= 10_000_000 ? 1.6 : 2.6;
  const farmScore = Math.round((implied / effort) * (days < 0 ? 0.9 : 1));
  return {
    daysListed: days,
    row: {
      slug: p.slug,
      name: p.name,
      implied_value_usd: implied,
      category: p.category,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      chains: p.chains,
      listed_at: p.listed_at,
      on_watchlist: onWatchlist,
      multiple: entry.multiple,
      momentum,
      seasoning,
      breadth,
      comp_count: entry.comps,
      farm_score: farmScore,
    },
  };
}

const L2_CHAINS = new Set(['Arbitrum', 'Base', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Polygon', 'Avalanche', 'BNB Chain', 'Solana', 'Sui', 'Aptos', 'Near', 'Fantom', 'Gnosis', 'Celo', 'Moonbeam', 'Starknet', 'Taiko', 'Sonic', 'Berachain', 'Monad', 'Sei', 'Injective', 'Tron', 'TON', 'Kaia', 'Plasma', 'Hyperliquid L1', 'Ethereum Classic', 'Cronos', 'Kava', 'Metis', 'Boba', 'Aurora', 'Harmony', 'Fuse', 'opBNB', 'Manta', 'Zircuit', 'X Layer', 'Unichain', 'Ink', 'Soneium', 'World Chain', 'Abstract', 'Corn', 'Fuel', 'Movement', 'Eclipse', 'Soon', 'Fogo']);

/** A plain-words cost line for working a protocol on a given chain. */
export function chainCost(chain: string): string {
  if (chain === 'Ethereum') return 'Ethereum mainnet gas runs $4-18 per transaction at normal load';
  if (L2_CHAINS.has(chain)) return `${chain} fees run about $0.05-0.60 per transaction`;
  return `${chain} fees are typically under $1 per transaction`;
}

function money(usd: number): string {
  if (usd >= 1_000_000_000) return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(0)}K`;
  return `$${usd}`;
}

interface Playbook {
  open: (p: Protocol) => string;
  core: (p: Protocol) => string;
  activity: (p: Protocol) => string;
}

/** The category playbooks: the first three steps of every plan, per category. */
const PLAYBOOKS: Record<string, Playbook> = {
  Lending: {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and connect a fresh wallet you use only for pre-token farming, so the position history is clean.`,
    core: (p) => `Supply a blue-chip asset (ETH or a major stablecoin) as collateral; a working position is $500-2,500, large enough to matter in a snapshot and small enough to exit in one transaction.`,
    activity: (p) => `Run one borrow-and-repay cycle against your collateral each week for 4-6 weeks; lenders weight borrowers who pay interest over wallets that only park funds.`,
  },
  Dexs: {
    open: (p) => `Open ${p.name} on ${p.chains[0]} with a dedicated farming wallet and bookmark the official app; never follow swap links from social posts.`,
    core: (p) => `Provide liquidity to the deepest pair (usually the chain's ETH or stablecoin pair); $500-2,000 in range earns fee share and marks the wallet as a liquidity provider, not a passer-by.`,
    activity: (p) => `Swap through the router 2-3 times a week for 4+ weeks, $50-250 a trade, and vary pairs and sizes; steady organic volume is what launch snapshots reward.`,
  },
  CDP: {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and read its collateral list and liquidation rules before depositing anything; CDP positions can be liquidated.`,
    core: (p) => `Open a vault with the safest collateral at a conservative ratio (keep liquidation price at least 40% away) and mint a modest amount of the stablecoin, $250-1,500.`,
    activity: (p) => `Hold the minted stablecoin inside the ecosystem (its savings vault or a paired pool) and top up collateral whenever the ratio drifts; an open, healthy vault held for 6+ weeks is the signal.`,
  },
  Yield: {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and check which vaults are native to the protocol rather than third-party strategies layered on top.`,
    core: (p) => `Deposit $500-2,500 into the flagship vault for the asset you already hold; prefer the vault with the longest track record over the highest advertised APY.`,
    activity: (p) => `Keep the deposit untouched for at least 6 weeks and claim or compound rewards weekly, so the wallet shows holding behaviour across several reward epochs.`,
  },
  'Yield Aggregator': {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and compare its vaults by underlying protocol; your exposure is to the strategy, not the aggregator alone.`,
    core: (p) => `Split $500-2,000 across the two largest vaults rather than chasing the top APY; aggregators that launch tokens usually weight total value and time, not one vault.`,
    activity: (p) => `Rebalance at most monthly and leave a continuous balance history of 6+ weeks; frequent in-out movement reads as mercenary farming and is often filtered.`,
  },
  Derivatives: {
    open: (p) => `Open ${p.name} on ${p.chains[0]}, deposit a small margin balance ($250-750) and set liquidation alerts; perps can wipe a careless account in one candle.`,
    core: (p) => `Trade small, hedged or delta-neutral where the venue allows it; the goal is genuine volume and open-interest history, not directional profit.`,
    activity: (p) => `Trade 2-4 sessions a week for 6+ weeks with varied size and both directions; consistent fee-paying flow is the metric points systems on perp venues actually count.`,
  },
  RWA: {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and complete any KYC or allowlist step first; real-world-asset protocols gate most products by jurisdiction.`,
    core: (p) => `Buy the entry-level tokenised asset (often a T-bill or credit product) at its minimum, typically $100-1,000, and hold it to at least one full yield distribution.`,
    activity: (p) => `Stay invested across two or more distribution cycles and keep the position through a redemption window without exiting; duration is the behaviour RWA issuers reward.`,
  },
  'Risk Curators': {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and read the curator's risk notes for its vaults; a curator's token, if it comes, rewards the vaults it actually manages.`,
    core: (p) => `Deposit $500-2,500 into the curator's flagship vault on its home lending market, choosing the vault with the largest share of the curator's own TVL.`,
    activity: (p) => `Hold through at least two reallocation cycles (usually 4-8 weeks) without withdrawing; curators publish vault changes, and wallets still deposited at each change are the visible loyal base.`,
  },
  'Onchain Capital Allocator': {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and map which underlying venues its vaults allocate to, so you know whose points you are also earning.`,
    core: (p) => `Deposit $500-2,500 into the largest allocator vault and leave the allocation engine to route it; do not chase the vault of the week.`,
    activity: (p) => `Keep the position for 6+ weeks and add on dips rather than rotating; allocator launches, when they come, weight time-weighted balances.`,
  },
  'Liquid Staking': {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and confirm the staking derivative is the protocol's own, not a third-party wrapper of it.`,
    core: (p) => `Stake a working amount ($250-1,500 of the base asset) directly through the protocol's own contract or app, not through an aggregator.`,
    activity: (p) => `Hold the liquid staking token in the wallet (or its official restaking partner) for 8+ weeks; unstaking before a snapshot is the classic way to farm nothing.`,
  },
  'Launchpad': {
    open: (p) => `Open ${p.name} on ${p.chains[0]} and register for its sale notifications; launchpads reward accounts created before a sale opens, not during it.`,
    core: (p) => `Complete the platform's staking or holding requirement at its lowest tier only ($100-500); higher tiers rarely change airdrop weight per dollar.`,
    activity: (p) => `Take part in at least two launches or sales, even at minimum size, over 4+ weeks; participation history is the record a launchpad token would be dropped against.`,
  },
};

const FALLBACK: Playbook = {
  open: (p) => `Open ${p.name} on ${p.chains[0]} from its official site (reach it via DefiLlama's protocol page, never a search ad) and connect a dedicated farming wallet.`,
  core: (p) => `Make the protocol's core deposit or stake with $250-1,500: the smallest position that is unambiguously real usage, in the product that holds most of its ${money(p.tvl_usd)} TVL.`,
  activity: (p) => `Use the protocol once a week for 6+ weeks (a deposit top-up, a claim, a vote or a swap) so the wallet shows a living history rather than a single drive-by transaction.`,
};

/**
 * A concrete farm plan for one protocol: five steps, each with what it costs
 * and how long it takes, built from the category playbook and the protocol's
 * own chains, size and record. Every step is 20-600 characters by design.
 */
export function farmSteps(p: Protocol, daysListed: number): string[] {
  const book = PLAYBOOKS[p.category ?? ''] ?? FALLBACK;
  const mainChain = p.chains[0] ?? 'Ethereum';
  const steps: string[] = [];
  steps.push(book.open(p));
  steps.push(`Fund the wallet on ${mainChain} first: ${chainCost(mainChain)}, and bridging in from another chain adds about 5-20 minutes and a second fee.`);
  steps.push(book.core(p));
  steps.push(book.activity(p));
  const ageLine =
    daysListed >= 0
      ? `${p.name} has run ${daysListed} days with no token recorded, so there is no announced deadline: farm in 6-week blocks and re-check the position monthly.`
      : `DefiLlama gives ${p.name} no listing date, so treat the timeline as unknown: farm in 6-week blocks and re-check monthly rather than rushing size in.`;
  steps.push(
    `${ageLine} Budget the whole plan at the deposit plus roughly $10-40 of fees over the first two months, and exit any position the moment a token is announced if you only came for the launch.`,
  );
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}

/** Build the whole board: candidates priced, ranked by implied value. */
export function buildRadar(snapshot: Snapshot): Radar {
  const { table, market } = categoryMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const priced: Priced[] = [];
  let tokenised = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) {
      tokenised += 1;
      continue;
    }
    if (!isLaunchCandidate(p)) continue;
    priced.push(priceProtocol(p, snapshot.as_of, table, market, watch.has(p.slug)));
  }
  priced.sort((a, b) => b.row.implied_value_usd - a.row.implied_value_usd || b.row.tvl_usd - a.row.tvl_usd || (a.row.slug < b.row.slug ? -1 : 1));
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const rows: BoardRow[] = priced.map((entry, i) => ({
    ...entry.row,
    rank: i + 1,
    farm_steps: farmSteps(bySlug.get(entry.row.slug)!, entry.daysListed),
  }));
  return {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    universe: snapshot.protocols.length,
    tokenised,
    candidates: rows.length,
    watchlist_size: snapshot.watchlist.length,
    total_implied_usd: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
    median_multiple: market,
    rows,
  };
}

/** The gate's own shape, checked before anything is written. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const [i, row] of rows.entries()) {
    if (row.rank !== i + 1) return `row ${row.slug}: rank ${row.rank} at position ${i + 1}`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${row.slug}: bad implied value`;
    if (row.implied_value_usd > previous) return `row ${row.slug}: implied value rises with rank`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug}: ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug}: a farm step of ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data file: the same board, with its workings, as a script. */
export function dataScript(radar: Radar): string {
  return `window.RADAR_DATA = ${JSON.stringify(radar)};\n`;
}
