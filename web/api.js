const BASE = "https://api.geckoterminal.com/api/v2";
const HEADERS = { accept: "application/json;version=20230302" };
const TTL = 60_000;

const memCache = new Map();

async function get(path) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE + path, { headers: HEADERS });
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1300));
      continue;
    }
    if (!res.ok) {
      const err = new Error(res.status === 404 ? "token_not_found" : "upstream_failed");
      err.status = res.status;
      throw err;
    }
    return res.json();
  }
}

function num(v) {
  if (v == null) return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  return isFinite(n) ? n : null;
}

function flag(v) {
  if (v === "yes") return true;
  if (v === "no") return false;
  return null;
}

function poolList(j) {
  if (!j || !Array.isArray(j.data)) return [];
  return j.data.map((d) => d.attributes || {});
}

function sumTrades(pools, window_) {
  let buys = 0, sells = 0, any = false;
  for (const p of pools) {
    const t = p.transactions && p.transactions[window_];
    if (t && typeof t.buys === "number") {
      buys += t.buys;
      sells += t.sells;
      any = true;
    }
  }
  return any ? { buys, sells } : null;
}

function oldestPoolAge(pools) {
  let oldest = null;
  for (const p of pools) {
    const t = p.pool_created_at ? Date.parse(p.pool_created_at) : NaN;
    if (isFinite(t) && (oldest === null || t < oldest)) oldest = t;
  }
  if (oldest === null) return null;
  return Math.max(0, Math.floor((Date.now() - oldest) / 1000));
}

function topPoolChange(pools) {
  for (const p of pools) {
    const c = p.price_change_percentage && p.price_change_percentage.h24;
    const n = num(c);
    if (n !== null) return n;
  }
  return null;
}

export async function fetchToken(mint) {
  const hit = memCache.get(mint);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const p = `/networks/solana/tokens/${mint}`;
  const [infoRes, tokRes, poolsRes] = await Promise.allSettled([
    get(p + "/info"),
    get(p + "?include=top_pools"),
    get(p + "/pools?page=1"),
  ]);
  if (tokRes.status === "rejected" && poolsRes.status === "rejected") {
    throw tokRes.reason;
  }

  const tok = tokRes.status === "fulfilled" ? tokRes.value.data.attributes : null;
  const info = infoRes.status === "fulfilled" ? infoRes.value.data.attributes : null;
  const pools = poolList(poolsRes.status === "fulfilled" ? poolsRes.value : null);
  const includedPools = tokRes.status === "fulfilled"
    ? (tokRes.value.included || []).filter((x) => x.type === "pool").map((x) => x.attributes || {})
    : [];

  const tradePools = pools.length ? pools : includedPools;
  const trades = sumTrades(tradePools, "h24");
  const reserveSum = pools.reduce((s, x) => s + (num(x.reserve_in_usd) || 0), 0);

  let liquidity = tok ? num(tok.total_reserve_in_usd) : null;
  if (!liquidity || liquidity <= 0) {
    liquidity = reserveSum > 0 ? reserveSum
      : (includedPools.length ? (num(includedPools[0].reserve_in_usd) || null) : null);
  }

  const holders = info && info.holders ? info.holders : null;
  const top10 = holders && holders.distribution_percentage ? num(holders.distribution_percentage.top_10) : null;

  const base = tok ? { name: tok.name, symbol: tok.symbol }
    : (info ? { name: info.name, symbol: info.symbol } : null);
  if (!base) throw new Error("token_not_found");

  const value = {
    token: {
      mint,
      name: base.name,
      symbol: base.symbol,
      image: (tok && tok.image_url) || (info && info.image_url) || null,
      price: tok ? num(tok.price_usd) : null,
      change24h: topPoolChange(tradePools),
      fdv: tok ? num(tok.fdv_usd) : null,
      mcap: tok ? num(tok.market_cap_usd) : null,
      supply: tok ? num(tok.total_supply) : null,
    },
    market: {
      liquidity,
      volume24: tok && tok.volume_usd ? num(tok.volume_usd.h24) : null,
      pools: pools.length || includedPools.length || null,
      oldestPoolAgeSec: oldestPoolAge(tradePools),
      buys: trades ? trades.buys : null,
      sells: trades ? trades.sells : null,
    },
    safety: {
      mintAuthority: info ? flag(info.mint_authority) : null,
      freezeAuthority: info ? flag(info.freeze_authority) : null,
      isHoneypot: info ? flag(info.is_honeypot) : null,
      top10Pct: top10,
      holders: holders ? num(holders.count) : null,
      devPct: info ? num(info.developer_holding_percentage) : null,
      gtScore: info ? num(info.gt_score) : null,
      verified: info ? info.gt_verified === true : false,
    },
    socials: {
      twitter: (info && info.twitter_handle) || null,
      telegram: (info && info.telegram_handle) || null,
      websites: info && Array.isArray(info.websites) ? info.websites.slice(0, 3) : [],
    },
  };
  memCache.set(mint, { at: Date.now(), value });
  return value;
}

const searchCache = new Map();

export async function searchTokens(q) {
  const query = String(q || "").trim().slice(0, 80);
  if (!query) return [];
  const key = query.toLowerCase();
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < 120_000) return hit.value;

  let j;
  try {
    j = await get("/search/pools?query=" + encodeURIComponent(query) + "&network=solana");
  } catch {
    return [];
  }
  const skip = new Set([
    "So11111111111111111111111111111111111111112",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  ]);
  const seen = new Set();
  const results = [];
  for (const item of (j.data || [])) {
    const rel = item.relationships && item.relationships.base_token && item.relationships.base_token.data;
    if (!rel || !rel.id || !rel.id.startsWith("solana_")) continue;
    const mint = rel.id.slice(7);
    if (skip.has(mint) || seen.has(mint)) continue;
    seen.add(mint);
    const full = (item.attributes && item.attributes.name) || "";
    const name = full.split(" / ")[0] || mint.slice(0, 6);
    results.push({ mint, name });
    if (results.length >= 8) break;
  }
  searchCache.set(key, { at: Date.now(), value: results });
  return results;
}
