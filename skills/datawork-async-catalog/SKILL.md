---
name: datawork-async-catalog
description: Run asynchronous progressive cataloging (Tier 0 envelope -> Tier 1 outline/2A snapshot -> Tier 2 targeted content) for DataWork documents and multimodal assets using KB-scoped SKOS vocabularies, dual-path policies (immutable original_path + L1 virtual navigation tree), soft-gate confidence review, and external QC writeback. Use whenever organizing newly ingested or unfiled assets, reviewing pending catalog suggestions, resolving OOV candidate tags, or writing back external quality-check verdicts.
---

# DataWork Asynchronous Progressive Cataloging Workflow

Keep DataWork domain-neutral and zero-ETL: instead of maintaining brittle path regex rules or scanning full bodies on every file, escalate through DataWork's 4-layer archive only as far as needed to classify each asset accurately.

> **Single Shared Skill, Dual Execution Boundary**:
> - **Manual Web UI uploads (`source_system="web"`)**: the DataWork server worker loads this exact `SKILL.md` directly and executes the same exemplar-grounded workflow automatically when `catalog_auto_enabled=true`.
> - **CLI / MCP / External Connectors (`source_system!="web"`)**: the server leaves parsed files in `catalog_status="pending"` without spending server-side LLM tokens; external Agents pull pending files via `list_pending_catalog_files` (`dw catalog pending`), retrieve confirmed library exemplars via `find_catalog_exemplars` (`dw catalog exemplars`), and write back via `apply_catalog_suggestion` (`dw catalog apply`).

Before setup, switching servers, or starting OAuth, follow [datawork-auth-setup](../datawork-auth-setup/SKILL.md).

## Core Invariants

1. **Unified Logical Address (`virtual_path` + `display_title`) vs. Immutable Original (`original_path` + `original_file_name`)**:
   - `original_path` and `original_file_name` are immutable provenance and high-signal Tier 0 classification clues. Never erase or overwrite them.
   - `hierarchy_path` (L1 virtual navigation tree) and `display_title` (`knowledge_document_title`) are inferred **together in a single pass** to avoid duplicate VLM/LLM calls:
     - `virtual_path_policy`: `auto_organize` | `mirror_source_then_inbox` | `suggest_only`.
     - `title_policy`: `opaque_only` (default: rename only meaningless filenames such as pure digits, UUIDs, `IMG_8492.jpg`, `微信图片_*`, `扫描件_*`) | `skill_normalize` (apply domain naming convention) | `suggest_only` | `preserve_original`.
2. **Manual Sovereignty**: Manual virtual paths, titles (`source="manual"`), tags, and profile overrides are locked at highest priority and must never be overwritten by automated cataloging.
3. **KB-Isolated SKOS First**: Always load the target library's private `knowledge_base_vocabularies` (plus explicitly bound organization vocabularies) via `list_knowledge_bases(include_document_fields=true)` before suggesting tags. Never invent uncontrolled tags when `strict_mode=true`; let unknown concepts enter the OOV candidate pool.
4. **Exemplar-First Path & Naming Alignment**: Always align `suggested_virtual_path` and `suggested_title` to confirmed in-library exemplars returned by `find_catalog_exemplars` (prioritizing `manual_locked` human-approved files over `auto_applied`) rather than inventing ad-hoc directory trees or naming templates.

## Step 0 — Pull Pending Work (External Agents)

When running outside the DataWork server (CLI / MCP / scheduled curation agent):
1. Call `list_pending_catalog_files(knowledge_base_id, source_system?, limit?)` (or `dw catalog pending <kb-uuid>`) to obtain parsed files with `catalog_status="pending"`, their Tier 0 `envelope`, and `is_opaque_filename`.
2. Load the KB's SKOS vocabularies and document profile schema once via `list_knowledge_bases(include_document_fields=true)`.

## Step 1 — Tier 0: Envelope + Exemplar Classification (0 Body Tokens)

1. Inspect `get_document` (file name, `original_path`, `hierarchy_path`, `envelope`: `mime_type`, `source_channel`, `sender`, `author`, `received_at`, `sibling_sample`) and call `find_catalog_exemplars(knowledge_base_id, file_name, original_path, exclude_document_id, limit=5)` to fetch confirmed sibling/similar-archive exemplars (`virtual_path`, `display_title`, `tags`, `profile_fields`).
2. If the filename, `original_path`, and confirmed exemplars unambiguously determine the target L1 path, logical title (when needed under `title_policy`), SKOS tags, and required index fields with confidence `>= threshold`, **stop at Tier 0** and call `apply_catalog_suggestion` with `reasoning_tier: "envelope"`.

## Step 2 — Tier 1: Outline & Layer 2A Snapshot Escalation

Escalate to Tier 1 **only** when Tier 0 is opaque (e.g., `IMG_8492.jpg`, `微信图片.pdf`, `新建表格.xlsx`) or below confidence threshold:
1. Call `get_document_outline` (L0 summary + L1 section/slide/sheet outline + `parse_quality` signals).
2. For images, videos, or external-reference assets (`storage_mode="external_reference"`), call `get_asset_preview` to inspect Layer 2A static snapshots (cover WebP, sprite sheet, keyframes, or `table_preview.json`).
3. If confidence is now sufficient and required fields are filled, call `apply_catalog_suggestion` with `reasoning_tier: "outline"`.

## Step 3 — Tier 2: Targeted Content Read & Exemplar Re-Alignment

Escalate to Tier 2 **only** when required index fields (e.g., entity ID, encounter/visit date) remain missing or need alignment:
1. Call `read_document_chunks` on the leading page/section only (do not sweep the entire document).
2. Re-query `find_catalog_exemplars(knowledge_base_id, query=<extracted entity/topic>, file_name, original_path, exclude_document_id, limit=5)` (or `browse_knowledge_tree`) to align entity identifiers, directory conventions, and naming style with existing confirmed archives (e.g., normalizing `001` to existing `P001` and matching `YYYY-MM-DD_<Entity>_<DocType>.ext`) so duplicate entity folders are never created.
3. Call `apply_catalog_suggestion` with `reasoning_tier: "content"` and exact `evidence` quotes + locators.

## Step 4 — Review Queue, HITL Approval, Rollback & External QC Writeback

- **Review pending suggestions**: call `list_catalog_review_queue(knowledge_base_id)` or `dw catalog review <kb-uuid> [--interactive]` to inspect low-confidence paths, titles, candidate tags, and OOV terms.
- **Approve / Reject & Learn Aliases**: call `resolve_catalog_review` (or `dw catalog approve|reject`) to lock human-approved paths/titles as `manual_locked` (which automatically boosts them as top exemplars for future files) and optionally learn corrected raw terms as SKOS aliases.
- **Rollback**: if an automated cataloging pass misfiled a document, call `rollback_catalog_suggestion(knowledge_base_id, document_id, expected_catalog_revision?)` to restore the prior virtual path, title, and tags cleanly.
- **External Domain QC**: Domain-specific checks (such as blurry photo detection, scan legibility, or clinical completeness) run outside DataWork core against ingestion events + Layer 2A snapshots and write back `qc:*` tags via `update_document_metadata` without blocking archive ingestion.
