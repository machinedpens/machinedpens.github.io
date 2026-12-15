# Fast checker VM

Runs the once-a-minute Autmog feed check outside Cloudflare and reports to the push
Worker's `POST /fast/ingest` (Bearer `FAST_INGEST_SECRET`). The Worker keeps all alert,
dedupe, backoff and refusal logic (`fastTick`), and with `FAST_SOURCE = "remote"` its own cron
no longer fetches maker sites.

- VM: `mp-stockwatch-fast`, Google Cloud e2-micro, us-east1-b (always-free tier).
- Files on the VM: `/opt/mpfast/{checker.mjs,wba.mjs,node/}`, secrets in `/etc/mpfast/` (owner `mpfast`, mode 600).
- Service: `systemctl status mpfast`, logs: `journalctl -u mpfast -f`.
- Off switch: `node tools/push-admin.mjs fast-off` (checker then only probes the Worker and skips),
  or `sudo systemctl disable --now mpfast` on the VM.
- If the site refuses twice in a row the checker writes `/var/lib/mpfast/STOPPED` and stops fetching.
  Only remove it (and restart) after the site owner has allowed the bot.
- Dry run (fetch only, no Worker): `sudo -u mpfast /opt/mpfast/node/bin/node /opt/mpfast/checker.mjs --once --dry`.
