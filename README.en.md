# dsh-connect-loomy-next

Brings the chat models of your locally signed-in **Loomy** (iFlytek office assistant) desktop app into
DeepSeek Harness, with a multi-account failover pool, point balances & ledger history, and per-model
multiplier display and visibility toggles.

## Highlights

- **Zero macOS Keychain prompts during normal runtime**: the Host plugin never invokes `security`,
  reads Keychain, or touches `safeStorage`. Pinned by unit tests.
- **Multi-account pool**: paste one or more Loomy session strings (verified against the upstream
  before saving). With pool failover enabled, an expired or rate-limited account is automatically
  retried against the next usable account.
- **Credits overview**: available total, permanent points, daily gift points and recent ledger rows
  for every account. Loomy's daily gift points refresh automatically upstream (there is no manual
  "check-in" endpoint, so this plugin does not pretend to offer one).
- **Model catalog & multipliers**: prefers `/models` and falls back to `/desktop/models`, enriched
  with multipliers from Loomy's local cache. Per-model visibility checkboxes apply immediately.
- **Capabilities tab**: the settings page has four tabs (Accounts & Credits / Models / Capabilities /
  Diagnostics). The Capabilities tab offers immediate-effect switches: composer points readout,
  readout seat (model picker vs stats dock), refresh cadence, sidebar panel entry, and post-turn
  points backfill.

## Adding credentials

1. **Paste session in the settings page**: open Settings → **Loomy Next**, paste the session / Bearer
   token / JSON into "Add Loomy session", and click Verify & Add. Stored at
   `~/.dsh/storages/dsh-connect-loomy-next/accounts.json` with `0600` permissions.
2. **Optional one-off manual import from the desktop client** (useful on macOS builds that store the
   session encrypted in `~/.loomy/cache/official-models/session.enc`):

   ```bash
   node scripts/import-local-session.mjs --yes
   ```

   Running this command **manually in a terminal** may trigger **one** macOS Keychain authorization
   dialog for `Loomy Safe Storage`. Only the manual script touches Keychain; once imported, the DSH
   plugin itself never does.
3. **Read-only plaintext desktop session**: when enabled, the plugin also reads a plaintext
   `auth-session.json` or `loomy-auth-session` LevelDB record if the installed Loomy build writes one.

## Development

```bash
pnpm install --registry=https://registry.npmjs.org
pnpm run check   # typecheck + vitest + tsdown build
```

## License

MIT — see `LICENSE` and `THIRD_PARTY_NOTICES.md`.
