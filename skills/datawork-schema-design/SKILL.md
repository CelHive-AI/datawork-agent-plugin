---
name: datawork-schema-design
description: Design and safely apply custom document type taxonomies, SKOS-style controlled tag vocabularies, Document Profile field schemas, and directory auto-tagging rules (.dwmeta.yaml) tailored to a user's domain using international and national standards without hardcoding industry vocabularies on the server. Use whenever the user wants to classify documents, define custom metadata fields, choose archival/business standards, configure vocabularies or document profiles, or standardize a knowledge base schema.
---

# DataWork Document Classification & Field Schema Modeling Workflow

DATAWork keeps the server domain-neutral (organization controlled vocabularies, typed Document Profiles, `.dwmeta.yaml` path rules, and optimistic-locked `dw vocab|profile apply`). Use this Skill to help the user select the right external standard for their domain, tailor a minimal high-signal schema, preview changes via `--dry-run`, and apply safely.

Before setup, switching servers, or starting OAuth, follow [datawork-auth-setup](../datawork-auth-setup/SKILL.md).

## Step 1 — Inspect Existing Configuration & Sample Real Documents

1. Call `list_knowledge_bases(status="active", include_document_fields=true)` to inspect existing `organization_vocabularies`, `root_paths`, and per-KB `document_fields`.
2. When a terminal with `dw.mjs` is available, export current configurations before proposing changes:
   ```sh
   node dw.mjs vocab export --kb "$KB_ID" -o current-vocab.json
   node dw.mjs profile export --kb "$KB_ID" -o current-profile.json
   ```
3. If the target KB already has published documents, inspect 3–5 representative files via `retrieve_files` → `get_document_outline` (L1) or `read_document_chunks` (L2, first page/chunks) so field definitions reflect actual evidence in the user's documents rather than guesswork.

## Step 2 — Align Domain & Load Only the Matching Standard Reference

Ask the user 2–3 concise questions (only what is not already clear from their prompt/files):
- Primary document scenario and compliance requirements (e.g., internal ops vs. archival compliance).
- Top 3–5 filtering, sorting, or batch-extraction questions they actually need to run.
- Scope of sharing: organization-wide controlled tags vs. KB-specific business fields.

Then read **only the relevant reference file(s)** on demand:
- General archival & knowledge organization (`Dublin Core / DCTERMS`, `SKOS`, `RiC-O`, `ISO 15489 / DA/T 94`): [archival-core.md](./references/archival-core.md)
- Government / enterprise policies & official documents (`GB/T 9704`, `DA/T 46`, `Akoma Ntoso`): [gov-policy.md](./references/gov-policy.md)
- Contracts, tenders, & procurement (`FIBO`, `OASIS UBL 2.1/2.3`): [contract-procurement.md](./references/contract-procurement.md)
- Financial reports & engineering/SOP technical docs (`XBRL`, `Schema.org Report`, `IEC 61355`, `ISO 82045`, `DITA`): [finance-engineering.md](./references/finance-engineering.md)

Users may freely combine or customize standards—treat references as starting blueprints, never rigid mandates.

## Step 3 — Apply DataWork Schema Guardrails

Every generated `vocab.json`, `profile.json`, and `.dwmeta.yaml` must satisfy these platform invariants:

1. **Field key & type contract (`DocumentProfile`)**:
   - `key`: lowercase snake_case (`^[a-z][a-z0-9_]{0,62}$`), unique per KB, max 40 fields (recommend **6–15 high-frequency fields** to keep extraction accurate and filters uncluttered).
   - Allowed `type` values: `text`, `number` (add ISO `unit` such as `CNY`/`USD`/`days`), `date` (`YYYY-MM-DD`), `tags` (bind `vocabularyId` or `allowedValues`), `parties`, `dates`.
   - Write concrete, evidence-grounded `instructions` for every field (e.g., exact date format, currency normalization, consolidated vs. standalone scope, when to leave empty instead of guessing).
2. **Never duplicate built-in system metadata**:
   - Do **not** create custom fields for `file_name`, `document_id`, `version_id`, `source_hash`, or `published_at` (always returned natively).
3. **Two-level SKOS controlled vocabularies (`vocab.json`) & Two-Stage Confirmation**:
   - **Knowledge-base scope (default for project isolation)**: Put domain/project-specific facets (`doc_type`, clinical/case/engineering taxonomies) at `scope: "knowledge_base"` so sibling libraries in the same organization never pollute each other.
   - **Organization scope (opt-in sharing)**: Reserve `scope: "organization"` strictly for cross-library governance facets (`confidentiality`, `department`, `region`, `lifecycle_status`) and bind them explicitly to target KBs (`vocab.bind`).
   - Include canonical `canonical_value`, common Chinese/English/abbreviation `aliases`, optional `parent_canonical_value` (SKOS broader hierarchy), and concise `scope_note` definitions so async cataloging agents classify accurately.
   - **Two-Stage Confirmation**: Start cold-start drafts at `lifecycle_mode: "draft"` (`strict_mode: false`), preview on 10–20 sample documents, let the user edit terms/aliases freely, then explicitly confirm and lock (`vocab.confirm` -> `lifecycle_mode: "active"`, `strict_mode: true`). Runtime out-of-vocabulary terms enter the OOV candidate pool (`vocab.resolve_oov` -> `promote` | `alias` | `reject`) instead of silently mutating formal vocabularies.
4. **Separate `original_path` from L1 `virtual_path` & keep index fields minimal**:
   - Keep `original_path` immutable for provenance and Tier 0 hints, and configure KB `virtual_path_policy` (`auto_organize` | `mirror_source_then_inbox` | `suggest_only`) for DataWork's L1 navigation tree.
   - Keep `DocumentProfile` minimal (5–8 high-signal index fields for filtering/sorting/grouping) and defer heavy domain-specific analysis/ETL to Schema-on-Read queries via industry Agents/Skills.

## Step 4 — Generate Artifacts, Dry-Run Preview & Explicit Apply

1. Write draft `vocab.json`, `profile.json`, and (if using local directory sync) `.dwmeta.yaml`.
2. **Mandatory dry-run before any mutation**:
   ```sh
   node dw.mjs vocab apply --kb "$KB_ID" -f vocab.json --dry-run
   node dw.mjs profile apply --kb "$KB_ID" -f profile.json --dry-run
   ```
3. Present a concise diff table (added/modified vocabularies, aliases, fields, types, units) and wait for explicit user confirmation.
4. Apply with optimistic concurrency protection (`expected_revision` is handled automatically by `dw`):
   ```sh
   node dw.mjs vocab apply --kb "$KB_ID" -f vocab.json
   node dw.mjs profile apply --kb "$KB_ID" -f profile.json
   ```
5. For existing published documents that need extraction under the new profile, preview before running backfill:
   ```sh
   node dw.mjs profile backfill --kb "$KB_ID" --document-id "$DOC_ID" --dry-run
   node dw.mjs profile backfill --kb "$KB_ID" --document-id "$DOC_ID"
   ```
6. Verify with `list_knowledge_bases(include_document_fields=true)` and a sample `retrieve_files` / `dw search` query.
