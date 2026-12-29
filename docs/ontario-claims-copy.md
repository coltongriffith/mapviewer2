# Ontario claims: outages and the saved copy

On 2026-12-28 (02:36 UTC) Ontario's MLAS map service began answering every query,
on every layer, with "Unable to complete operation". Every Ontario search failed.

**Live now.** When a provincial search fails, `/api/claims` asks the registry for
a bare row count. If that fails too, the visitor is told the province's registry
is down (`code: registry_down`) and gets a Try again button.

**Built, switched off.** `public.on_claims` can hold a weekly copy, used only when
live MLAS fails. Results from it say so and give the copy's date. It stays empty
because Ontario's copyright page allows non-commercial reproduction only (see
"Registry licences" in `qgis-plugin.md`). A licence was requested from
Copyright@ontario.ca on 2026-12-16.

To switch it on, once Ontario has agreed:

1. Actions → Apply migration → `20261229120000_on_claims_copy.sql`.
2. Settings → Secrets and variables → Actions → Variables: `ONTARIO_CLAIMS_COPY` = `on`.
3. Actions → Update Ontario Claims Copy → Run workflow. MLAS must be up for the
   first load; while it is down, the job retries daily.

To switch it off, delete the variable and run
`update on_claims_state set load_id = null, row_count = null, retrieved_on = null; truncate on_claims;`
