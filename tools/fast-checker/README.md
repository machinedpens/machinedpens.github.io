# Fast checker VM

Runs the once-a-minute Autmog feed check outside Cloudflare and reports to the push
Worker's `POST /fast/ingest` (Bearer `FAST_INGEST_SECRET`). The Worker keeps all alert,
dedupe, backoff and refusal logic (`fastTick`), and with `FAST_SOURCE = "remote"` its own cron
no longer fetches maker sites.

- VM: `mp-stockwatch-fast`, Google Cloud e2-micro, us-east1-b (always-free tier).
- Files on the VM: `/opt/mpfast/{checker.mjs,private-poll.mjs,wba.mjs,node/}`, secrets in `/etc/mpfast/` (owner `mpfast`, mode 600).
- Service: `systemctl status mpfast`, logs: `journalctl -u mpfast -f`.
- Off switch: `node tools/push-admin.mjs fast-off` (checker then only probes the Worker and skips),
  or `sudo systemctl disable --now mpfast` on the VM.
- If the site refuses twice in a row the checker writes `/var/lib/mpfast/STOPPED` and stops fetching.
  Only remove it (and restart) after the site owner has allowed the bot.
- Dry run (fetch only, no Worker): `sudo -u mpfast /opt/mpfast/node/bin/node /opt/mpfast/checker.mjs --once --dry`.
  That dry run is the public watch only. It does not fetch restricted sources.

## Restricted retailer sources

The same process also checks retailer sources that are not in this repo. The list, including any URL, is returned at runtime by `POST /fast/private/due` (`Authorization: Bearer` the ingest secret) and is not written to disk. Log lines carry a short hash of the slug, not a name or a URL. Do not add a source name, URL or platform to this repo.

Once a minute, after the public watch, the checker asks which sources are due and fetches only those. The Worker decides that. Its stored interval is at least 2 minutes (300 seconds when the admin omits one). A source that is disabled or paused is not due. The checker also keeps each source's last poll time, and a search source's cursor, in `/var/lib/mpfast/private-poll.json`, keyed by the same short slug hash used in logs. That local gate stops a source from being fetched again on the next minute when the Worker skipped a KV write and left `lastCheck` unchanged. After a VM restart the checker falls back to the Worker's due list and stored cursor until the next successful report.

Each fetch uses the same honest User-Agent as the public watch, and the same Web Bot Auth signer. There is no browser disguise, no cookie and no proxy. When the due row asks for `robots.txt`, the checker fetches it, waits 3 seconds, then fetches the feed, and posts both to `POST /fast/private/ingest`. The Worker disables the source if that `robots.txt` disallows the feed path. A refusal (401, 403, 429, a `cf-mitigated` header, or a 200 that is not an item list) is reported and the Worker pauses the source. The pause is the larger of `Retry-After` and a backoff that starts at 15 minutes and doubles, capped at 6 hours. After 3 refusals the source stays disabled until `POST /admin/private-sources/resume`. That resume is a Worker call. Deleting `/var/lib/mpfast/STOPPED` only restarts the public watch, and a public-watch stop file does not stop these checks.

`PRIVATE_SOURCES=off` skips this tick. `--dry` skips it too. A network failure on one source is not reported, so the Worker does not count it as a refusal. The Worker cron never fetches these sources. With `FAST_SOURCE` set to `remote` it does not fetch the public watch either.
