# TokenCheck

A plain-English Solana token safety check. Paste a token mint (or type a name like "bonk") and get a verdict a newcomer can act on: liquidity, holder concentration, whether the team can still mint or freeze, pool age, sell pressure, and the developer's own bag.

Built for the **Long Tail × CoinGecko hackathon — Consumer Apps track**.

- Live demo: <https://tokencheck-ftqinp9pg78.qoder.zone>
- Try it: <https://tokencheck-ftqinp9pg78.qoder.zone/t/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263>

![Home](docs/01-home.png)
![Looks OK verdict](docs/02-bonk.png)
![High risk verdict](docs/03-risky.png)

## What it does

TokenCheck answers one question — *should I buy this token?* — in a single card:

| Check | Plain-English question |
| --- | --- |
| Mint authority | Can the team print more tokens? |
| Freeze authority | Can the team freeze my wallet? |
| Honeypot flag | Can buyers actually sell? |
| Liquidity | Is there enough depth to exit? |
| Top-10 holders | Who holds the supply? |
| Pool age | Did this pool just launch? |
| 24h buys vs sells | Is it being dumped? |
| Developer bag | Does the team hold a big share? |

Each finding becomes a check row with a green / amber / red state, and the rows roll up into one of three verdicts: **Looks OK**, **Be careful**, **High risk**. Unknown data is shown as unknown instead of guessed.

## How CoinGecko API is used

Every number on the page comes from CoinGecko's onchain API (the GeckoTerminal API family, `api.geckoterminal.com/api/v2` — same data as the Pro `/onchain` endpoints). Three reads per check:

| Endpoint | What TokenCheck takes from it |
| --- | --- |
| `GET /networks/solana/tokens/{mint}/info` | holder distribution (top-10 %), holder count, mint/freeze authority, honeypot flag, developer holding %, GT score / verified badge, socials |
| `GET /networks/solana/tokens/{mint}?include=top_pools` | price, FDV, market cap, supply, aggregated liquidity, 24h volume, per-pool buy/sell counts |
| `GET /networks/solana/tokens/{mint}/pools?page=1` | pool creation dates (age of the main liquidity), up to 20 pools for 24h trade aggregation |
| `GET /networks/solana/search/pools?query=…` | name → mint search for the input box |

The data layer lives in [`web/api.js`](web/api.js): fetch, normalize, 60 s in-memory cache, one retry on HTTP 429. Attribution is shown in the page footer on every screen ("Market data from CoinGecko's onchain API").

## How Solana is used

- The product is Solana-native: it takes a Solana token mint (base58, 32–44 chars, validated client-side), and resolves Solana DEX pools (`network=solana`).
- Safety signals that matter on Solana specifically drive the verdict: SPL mint and freeze authorities, pump.fun-style new pools, top-10 wallet concentration including AMM pools, and 24 h sell pressure on Solana DEXes.
- Deep links (`/t/<mint>`) make every check shareable as a link, e.g. into a wallet chat or a Telegram group.

## Verdict scoring

Risk points are added per finding: active mint authority +25, active freeze authority +15, liquidity < $50k +15 (< $10k +30), top-10 wallets > 60 % (+12) / > 80 % (+25), main pool < 7 days old (+10) / < 24 h (+20), developer bag > 5 % (+10) / > 10 % (+20), sells > 2.5× buys over 24 h +10. A honeypot flag short-circuits to the worst verdict.

- `0–14` — **Looks OK** (no obvious red flags)
- `15–34` — **Be careful**
- `35+` — **High risk**

Scoring lives in [`web/app.js`](web/app.js) so the numbers behind a verdict are readable in one place.

## Layout

```
web/            the whole app — static files, no build step
  index.html
  styles.css
  app.js        routing + verdict scoring + UI
  api.js        CoinGecko onchain data client (fetch + normalization + cache)
dev/
  server.mjs    local static server with SPA fallback
docs/           screenshots used above
```

## Run locally

No dependencies, no build step. Any static file server with SPA fallback works:

```bash
node dev/server.mjs
# open http://127.0.0.1:4173
```

Then try BONK: `http://127.0.0.1:4173/t/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`

Deep links such as `/t/<mint>` must fall back to `index.html`.

## Configuration

None required. The app calls CoinGecko's public onchain API from the visitor's browser, so there is no server and no secret to hold. See [`.env.example`](.env.example).

To run against a keyed CoinGecko endpoint instead, the data client in `web/api.js` is the single place to change — but do not ship a key in front-end code; use a server-side proxy.

## Deploy

Publish the `web/` directory to any static host with an SPA fallback to `index.html`. No server, database, or environment variables are required.

## Honest limitations

- Holder distribution and the honeypot flag come from CoinGecko and can be `unknown` for very new tokens; the UI says so instead of guessing.
- "Top 10 wallets" includes trading pools, so concentration is deliberately lenient (warn at 60 %, flag at 80 %).
- Price change is read from the deepest trading pool, which dominates price discovery but may differ slightly from a composite index.
- Some networks block CoinGecko domains; TokenCheck shows a clear "try again" error instead of a blank page.
- This is a data reader, not financial advice.

## Data attribution

Market data by [CoinGecko](https://www.coingecko.com/en/api). TokenCheck is an independent project and is not affiliated with CoinGecko.

## License

MIT
