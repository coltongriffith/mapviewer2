# Ontario claims: outages, the saved copy, and the hourly check

On 2026-12-28 (02:36 UTC) Ontario's MLAS map service began answering every query,
on every layer, with "Unable to complete operation". Every Ontario search failed.

**Outage message.** When a provincial search fails, `/api/claims` asks the registry
for a bare row count. If that fails too, the visitor is told the province's
registry is down (`code: registry_down`) and gets a Try again button.

**Saved copy.** `update-on-claims.yml` copies Ontario's claims weekly into
`public.on_claims`, trying four times a day until it succeeds. The copy is used
only when live MLAS fails, and results from it say so and give its date. When MLAS is unavailable and the copy is empty, the loader tries the
[Ontario operational download](https://www.geologyontario.mines.gov.on.ca/mmd/mines/documents/claimaps/mlas_operational_gis_data.zip).
Only Operational_Cell_Claims is eligible. The stored date comes from the DBF
header. The loader rejects data over 30 days old, checks the schema and row
counts, then uses the same storage checks and publication process as live
MLAS. Later refreshes still use MLAS exclusively. Ontario's published terms allow non-commercial
reproduction only; permission was requested from Copyright@ontario.ca on
2026-12-16, and the owner reported on 2026-12-29 that Ontario agreed.

To switch the copy off, disable the workflow in Actions and run
`update on_claims_state set load_id = null, row_count = null, retrieved_on = null; truncate on_claims;`

**Hourly check.** `registry-check.yml` searches every registry through the live
site and emails hello@explorationmaps.com when one goes down, falls back to a
saved copy or comes back, and once a week either way.
