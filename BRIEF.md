# Issue 1140: retired Studio ingest control

Plan:
1. Confirm the baseline Studio typecheck failures against the production API contract.
2. Remove api.ingest, the mounted IngestSplash component, and its exclusive CSS rules. Update direct comments that name the removed component. Preserve useIngestEvents and normal snapshot refresh.
3. Run Studio typecheck/build plus the existing retired-endpoint and refresh tests. Use isolated test stores with AX_NO_AUTO_INGEST=1.
4. Commit the bounded removal, obtain independent Opus review, and prepare the PR. Root runs the full combined suite later.

Do not restore POST /api/ingest, add a background service, or alter experiment presentation. Keep reusable stream protocol code outside this correction.
