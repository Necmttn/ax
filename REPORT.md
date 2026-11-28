# Issue 1140: retired Studio ingest control

Baseline: 455dff0a.

The baseline Studio typecheck fails with TS2339 for c.live.ingestTrigger and two TS18046 errors in IngestSplash. The backend contract and route tests confirm that POST /api/ingest is retired.

The change removes api.ingest, its IngestSplash consumer, the Shell mount, and CSS used only by that control. It updates two direct comments. useIngestEvents still connects the Shell to CLI-driven refresh. No server route, background process, or storage contract changes.

Validation:
- Before: Studio typecheck exits 2 with the three baseline errors.
- After: Studio typecheck exits 0.
- Studio build exits 0.
- Studio and retired-endpoint tests: 373 pass, 0 fail, 832 assertions, 3.73 seconds.
- Root typecheck exits 0.
- Source search finds no remaining IngestSplash mount, api.ingest call, c.live.ingestTrigger call, or removed CSS selector.

The existing stream decoder/hook and its tests remain outside this bounded control removal. No keyword test is added for a deletion; the compiler checks the real API contract.
