# Pattern Forge Worker

Cloudflare Worker that turns a visitor prompt into a compact JSON milling recipe with **Workers AI**. It is isolated from `push-worker/` so Stock Watch alerts stay untouched.

The GitHub Pages game at `/pattern-forge/` works immediately with a local prompt engine. Deploy this Worker when you want the **Workers AI** status pill.

The originally requested `@cf/meta/llama-3.1-8b-instruct-fast` model is no longer on the Workers AI catalog. This Worker uses `@cf/ibm-granite/granite-4.0-h-micro`, a current low-Neuron instruct model that stays inside the **10,000 Neurons/day** free allocation for short JSON replies (`max_tokens: 180`).

## One-command deploy

```bash
cd pattern-worker
npm install
npx wrangler login
npx wrangler deploy
```

Wrangler prints a URL like `https://pattern-forge.<your-subdomain>.workers.dev`.

## Point the frontend at the Worker

In `pattern-forge/config.js`:

```js
window.PATTERN_FORGE_WORKER_URL = "https://pattern-forge.<your-subdomain>.workers.dev";
```

Bump the `?v=` on that script in `pattern-forge/index.html`, commit, and let GitHub Pages publish.

Until that constant is set, or if the Worker is offline / returns 429, the page falls back to the local engine and shows **Local Engine**.

## CORS and quota

- Production origin: `https://machinedpens.github.io`
- Localhost / 127.0.0.1 are allowed for testing
- About 8 recipe requests per IP per minute, then `429`
- Daily Workers AI free quota exhaustion also returns `429`; the frontend falls back locally

## Local check

```bash
npx wrangler dev
curl -X POST http://127.0.0.1:8787/recipe -H "Content-Type: application/json" -H "Origin: http://localhost:8080" -d "{\"prompt\":\"dragon scales\"}"
```
