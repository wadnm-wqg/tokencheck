import { fetchToken, searchTokens } from "./api.js";

const app = document.getElementById("app");
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const EXAMPLES = [
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", label: "BONK" },
  { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", label: "WIF" },
  { mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", label: "POPCAT" },
];

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const isNum = (n) => typeof n === "number" && isFinite(n);

function money(n) {
  if (!isNum(n) || n <= 0) return "—";
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e4) return "$" + (n / 1e3).toFixed(1) + "K";
  if (n >= 1) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return "$" + n.toFixed(2);
}

function price(n) {
  if (!isNum(n) || n <= 0) return "—";
  if (n >= 1) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 0.001) return "$" + n.toFixed(5);
  const zeros = Math.floor(-Math.log10(n));
  const digits = n.toFixed(Math.min(zeros + 4, 12));
  return "$" + digits;
}

function pctText(n, digits = 1) {
  if (!isNum(n)) return "—";
  return n.toFixed(digits) + "%";
}

function ageText(sec) {
  if (!isNum(sec)) return null;
  if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + " minutes";
  if (sec < 86400) return Math.round(sec / 3600) + " hours";
  const d = Math.floor(sec / 86400);
  if (d < 60) return d + (d === 1 ? " day" : " days");
  const m = Math.floor(d / 30);
  if (m < 24) return m + (m === 1 ? " month" : " months");
  return (d / 365).toFixed(1) + " years";
}

function shortMint(m) { return m.slice(0, 4) + "…" + m.slice(-4); }

/* ---------------- verdict logic ---------------- */

function buildChecks(t) {
  const s = t.safety || {};
  const m = t.market || {};
  const checks = [];
  let score = 0;

  checks.push(s.mintAuthority === true
    ? { st: "bad", q: "Can the team still create more tokens?", a: "Yes — <b>mint authority is still active</b>. The creators can print more supply whenever they want, which dilutes what you buy." }
    : s.mintAuthority === false
      ? { st: "ok", q: "Can the team still create more tokens?", a: "No — <b>mint authority is revoked</b>. The supply is fixed and nobody can print more." }
      : { st: "unknown", q: "Can the team still create more tokens?", a: "CoinGecko doesn't have this information for the token right now." });
  if (s.mintAuthority === true) score += 25;

  checks.push(s.freezeAuthority === true
    ? { st: "bad", q: "Can the team freeze your tokens?", a: "Yes — <b>freeze authority is still active</b>. They could lock the token in your wallet so you can't sell." }
    : s.freezeAuthority === false
      ? { st: "ok", q: "Can the team freeze your tokens?", a: "No — <b>freeze authority is revoked</b>. Nobody can block your wallet from transferring or selling." }
      : { st: "unknown", q: "Can the team freeze your tokens?", a: "CoinGecko doesn't have this information for the token right now." });
  if (s.freezeAuthority === true) score += 15;

  if (isNum(m.liquidity)) {
    const st = m.liquidity < 10000 ? "bad" : m.liquidity < 50000 ? "warn" : "ok";
    const note = st === "ok" ? "There is enough money in the trading pools that small sells won't move the price much."
      : st === "warn" ? "Liquidity is thin. A single large sell could move the price a lot."
        : "Liquidity is extremely thin. You may not be able to sell without crashing the price.";
    checks.push({ st, q: "Is there enough liquidity to sell?", a: "<b>" + money(m.liquidity) + "</b> sits in the token's top trading pools. " + note });
    if (st === "bad") score += 30; else if (st === "warn") score += 15;
  } else {
    checks.push({ st: "unknown", q: "Is there enough liquidity to sell?", a: "No trading pools were found for this token, so there may be nowhere to trade it." });
  }

  if (isNum(s.top10Pct)) {
    const st = s.top10Pct > 80 ? "bad" : s.top10Pct > 60 ? "warn" : "ok";
    checks.push({
      st,
      q: "Who holds most of the supply?",
      a: "The top 10 wallets hold <b>" + pctText(s.top10Pct) + "</b> of all tokens" +
        (isNum(s.holders) ? " (" + s.holders.toLocaleString("en-US") + " holders in total)" : "") +
        ". Trading pools count as wallets, so some concentration is normal — but a handful of wallets controlling most of the supply can dump on you.",
    });
    if (st === "bad") score += 25; else if (st === "warn") score += 12;
  } else {
    checks.push({ st: "unknown", q: "Who holds most of the supply?", a: "Holder distribution is not available for this token right now." });
  }

  if (isNum(m.oldestPoolAgeSec)) {
    const st = m.oldestPoolAgeSec < 86400 ? "bad" : m.oldestPoolAgeSec < 7 * 86400 ? "warn" : "ok";
    checks.push({
      st,
      q: "How old is the main trading pool?",
      a: "The oldest of the token's top pools opened <b>" + ageText(m.oldestPoolAgeSec) + " ago</b>. Brand-new pools give creators room to pull the liquidity and disappear.",
    });
    if (st === "bad") score += 20; else if (st === "warn") score += 10;
  }

  if (isNum(m.buys) && isNum(m.sells) && (m.buys + m.sells) >= 20) {
    const ratio = m.buys === 0 ? Infinity : m.sells / m.buys;
    const st = ratio > 2.5 ? "bad" : ratio > 1.4 ? "warn" : "ok";
    checks.push({
      st,
      q: "Are more people selling than buying?",
      a: "In the last 24 hours the top pools saw <b>" + m.buys.toLocaleString("en-US") + " buys</b> and <b>" + m.sells.toLocaleString("en-US") + " sells</b>. Heavy selling can mean early holders are cashing out.",
    });
    if (st === "bad") score += 10;
  } else {
    checks.push({ st: "unknown", q: "Are more people selling than buying?", a: "Not enough recent trades to tell." });
  }

  if (isNum(s.devPct)) {
    const st = s.devPct > 10 ? "bad" : s.devPct > 5 ? "warn" : "ok";
    checks.push({
      st,
      q: "How much does the developer hold?",
      a: "The token's creator wallet holds <b>" + pctText(s.devPct) + "</b> of the supply. A large developer bag is a big overhang — they can sell at any time.",
    });
    if (st === "bad") score += 20; else if (st === "warn") score += 10;
  }

  return { checks, score };
}

function verdictOf(t, score) {
  if (t.safety && t.safety.isHoneypot === true) {
    return {
      level: "bad", stamp: "Do not buy",
      head: "This token behaves like a honeypot.",
      body: "CoinGecko flags this token as a honeypot: buyers can purchase but often cannot sell. Treat it as unsafe.",
    };
  }
  if (score >= 35) {
    return {
      level: "bad", stamp: "High risk",
      head: "High risk — most people should stay away.",
      body: "Several serious red flags showed up in this token's on-chain data. If you still want in, size it as money you can afford to lose completely.",
    };
  }
  if (score >= 15) {
    return {
      level: "warn", stamp: "Be careful",
      head: "Be careful with this one.",
      body: "A few things stand out that you should look at before buying. None of them is fatal on its own — read the checks below.",
    };
  }
  return {
    level: "ok", stamp: "Looks OK",
    head: "No obvious red flags.",
    body: "This token passes the basic on-chain checks we run. That doesn't make it a good investment — it means we didn't find the usual danger signs.",
  };
}

/* ---------------- rendering ---------------- */

function homeView() {
  return `
  <section class="hero">
    <span class="kicker">60-second reality check</span>
    <h1>Is this token safe to buy?</h1>
    <p class="sub">Paste a Solana token address — or type a name like “bonk”. You'll get a plain-English verdict: liquidity, who holds the supply, whether the team can still mint or freeze, and whether people are dumping.</p>
    <form class="search" id="searchForm" autocomplete="off">
      <input id="q" placeholder="Token address or name" aria-label="Solana token address or name" spellcheck="false">
      <button type="submit" id="go">Check token</button>
    </form>
    <div class="examples">Try:
      ${EXAMPLES.map(e => `<button type="button" class="chip" data-mint="${e.mint}">${e.label}</button>`).join("")}
    </div>
    <div class="suggest" id="suggest"></div>
  </section>
  <section class="what">
    <h2>What we check</h2>
    <ul>
      <li><span class="dot"></span><span><strong>Can they print more?</strong> Whether mint and freeze authorities are still active.</span></li>
      <li><span class="dot"></span><span><strong>Can you actually sell?</strong> Liquidity depth and how old the main trading pool is.</span></li>
      <li><span class="dot"></span><span><strong>Who's holding the bag?</strong> Top-10 wallet concentration, holder count and the developer's own bag.</span></li>
      <li><span class="dot"></span><span><strong>Which way is it moving?</strong> Buys vs sells in the last 24 hours.</span></li>
    </ul>
  </section>`;
}

function loadingView(mint) {
  return `
  <a class="back" href="/">← Back</a>
  <div class="state">
    <h2>Checking this token…</h2>
    <p>Reading liquidity, holders, authorities and recent trades from CoinGecko's onchain data.</p>
    <p class="mint">${esc(mint)}</p>
    <div class="skel"><div></div><div></div><div></div></div>
  </div>`;
}

function errorView(mint, code) {
  const msg = code === "token_not_found"
    ? "CoinGecko doesn't list this token on Solana. Double-check the address — or it may be too new to have any trading data."
    : "We couldn't load data for this token right now. It's usually temporary — try again in a moment.";
  return `
  <a class="back" href="/">← Back</a>
  <div class="state">
    <h2>Couldn't check this token</h2>
    <p>${esc(msg)}</p>
    <p class="mint">${esc(mint)}</p>
    <div class="verdict-actions"><button class="btn-ghost" id="retry">Try again</button></div>
  </div>`;
}

function tokenView(t) {
  const { checks, score } = buildChecks(t);
  const v = verdictOf(t, score);
  const tk = t.token, s = t.safety || {}, m = t.market || {};
  const change = isNum(tk.change24h) ? tk.change24h : null;
  const changeCls = change == null ? "flat" : change > 0.05 ? "up" : change < -0.05 ? "down" : "flat";
  const changeTxt = change == null ? "24h —" : (change > 0 ? "+" : "") + change.toFixed(1) + "% 24h";
  const verified = s.verified
    ? `<span class="change up" title="Token info verified by CoinGecko">✓ CoinGecko verified</span>`
    : "";

  const icons = { ok: "✓", warn: "!", bad: "✕", unknown: "?" };

  return `
  <a class="back" href="/">← Check another token</a>
  <div class="token-head">
    ${tk.image ? `<img class="avatar" src="${esc(tk.image)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=avatar-fallback>${esc((tk.symbol || '?')[0])}</div>'">` : `<div class="avatar-fallback">${esc((tk.symbol || "?")[0])}</div>`}
    <div>
      <h1>${esc(tk.name || "Unknown token")} <span class="sym">$${esc(tk.symbol || "?")}</span></h1>
      <div class="price-line">
        <span>${price(tk.price)}</span>
        <span class="change ${changeCls}">${changeTxt}</span>
        ${verified}
      </div>
    </div>
  </div>

  <section class="verdict" data-level="${v.level}">
    <span class="stamp">${v.stamp}</span>
    <h2>${v.head}</h2>
    <p>${v.body}</p>
    <div class="verdict-actions">
      <button class="btn-ghost" id="share">Copy link to this check</button>
      <button class="btn-ghost" id="refresh">Refresh now</button>
    </div>
  </section>

  <div class="stats">
    <div class="stat"><div class="k">Liquidity</div><div class="v">${money(m.liquidity)}</div><div class="h">in top pools</div></div>
    <div class="stat"><div class="k">24h volume</div><div class="v">${money(m.volume24)}</div><div class="h">${isNum(m.buys) && isNum(m.sells) ? (m.buys + m.sells).toLocaleString("en-US") + " trades" : "last 24 hours"}</div></div>
    <div class="stat"><div class="k">Market cap</div><div class="v">${money(tk.mcap || tk.fdv)}</div><div class="h">${isNum(tk.mcap) ? "circulating" : "fully diluted"}</div></div>
    <div class="stat"><div class="k">Holders</div><div class="v">${isNum(s.holders) ? s.holders.toLocaleString("en-US") : "—"}</div><div class="h">${isNum(m.pools) ? m.pools + " pools tracked" : "wallet count"}</div></div>
  </div>

  <h2 class="checks-title">What we found</h2>
  <ul class="checks">
    ${checks.map(c => `
      <li class="check" data-status="${c.st}">
        <span class="check-icon" aria-hidden="true">${icons[c.st]}</span>
        <div>
          <p class="q">${c.q}</p>
          <p class="a">${c.a}</p>
        </div>
      </li>`).join("")}
  </ul>

  <div class="meta">
    <div>Contract: <span class="mint">${esc(tk.mint)}</span></div>
    ${s.gtScore != null ? `<div>CoinGecko trust score: ${Number(s.gtScore).toFixed(0)} / 100</div>` : ""}
    <div>Data: CoinGecko onchain API · checked just now · this is not financial advice.</div>
  </div>`;
}

/* ---------------- routing ---------------- */

function currentMint() {
  const m = location.pathname.match(/^\/t\/([^\/]+)\/?$/);
  return m ? decodeURIComponent(m[1]) : null;
}

function navigate(path) {
  history.pushState({}, "", path);
  render();
}

async function renderToken(mint) {
  app.innerHTML = loadingView(mint);
  if (!MINT_RE.test(mint)) {
    app.innerHTML = errorView(mint, "token_not_found");
    return;
  }
  try {
    const t = await fetchToken(mint);
    if (currentMint() !== mint) return;
    app.innerHTML = tokenView(t);
    document.title = (t.token.symbol ? "$" + t.token.symbol : "Token") + " — TokenCheck";
    document.getElementById("share")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      try {
        await navigator.clipboard.writeText(location.href);
        btn.textContent = "Link copied ✓";
        setTimeout(() => { btn.textContent = "Copy link to this check"; }, 1800);
      } catch {
        btn.textContent = location.href;
      }
    });
    document.getElementById("refresh")?.addEventListener("click", () => renderToken(mint));
  } catch (err) {
    if (currentMint() !== mint) return;
    app.innerHTML = errorView(mint, err.message || "upstream_failed");
    document.getElementById("retry")?.addEventListener("click", () => renderToken(mint));
  }
}

function wireHome() {
  const form = document.getElementById("searchForm");
  const input = document.getElementById("q");
  const suggest = document.getElementById("suggest");
  let timer = null;
  let seq = 0;

  const go = (mint) => navigate("/t/" + encodeURIComponent(mint));

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (MINT_RE.test(v)) return go(v);
    const first = suggest.querySelector("button");
    if (first) return go(first.dataset.mint);
    input.focus();
  });

  document.querySelectorAll(".chip[data-mint]").forEach((b) =>
    b.addEventListener("click", () => go(b.dataset.mint)));

  input.addEventListener("input", () => {
    const v = input.value.trim();
    clearTimeout(timer);
    suggest.innerHTML = "";
    if (v.length < 2 || MINT_RE.test(v)) return;
    timer = setTimeout(async () => {
      const mine = ++seq;
      try {
        const results = await searchTokens(v);
        if (mine !== seq) return;
        suggest.innerHTML = results.map((r) => `
          <button type="button" data-mint="${esc(r.mint)}">
            <span class="s-name">${esc(r.name)}</span>
            <span class="s-mint">${esc(shortMint(r.mint))}</span>
          </button>`).join("");
        suggest.querySelectorAll("button").forEach((b) =>
          b.addEventListener("click", () => go(b.dataset.mint)));
      } catch {}
    }, 350);
  });
}

function render() {
  const mint = currentMint();
  if (mint) {
    renderToken(mint);
  } else {
    document.title = "TokenCheck — plain-English Solana token safety check";
    app.innerHTML = homeView();
    wireHome();
  }
  window.scrollTo(0, 0);
}

window.addEventListener("popstate", render);
render();
