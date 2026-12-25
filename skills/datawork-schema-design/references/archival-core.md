# Archival Core Reference (DCTERMS + SKOS + RiC-O + ISO 15489 / DA/T 94)

Use this baseline when designing a general enterprise repository, multi-department archive, or records-governance knowledge base.

## 1. Core Methodology Principles
- **Records Continuum (ISO 15489)**: Bind identity, business context, and access scope at ingestion—not as an afterthought.
- **Provenance & Original Order**: Keep source directory paths in `source_identity` / `hierarchy_path`, while using controlled tags for cross-cutting facets.
- **RiC-O Separation**:
  - `Record` (logical document identity `document_id`) vs. `Instantiation` (specific format/version `version_id` + `source_hash`).
  - `RecordSet` (case file / bundle of related files, e.g., project or procurement dossier).
  - Strong semantic relations: `supersedes` (replaces obsolete policy), `amends` (supplemental agreement), `implements` (detailed rules under parent policy), `references`.

## 2. Recommended Controlled Vocabularies (`SKOS` Style)
| Vocabulary `code` | Purpose | Example Canonical Terms (`prefLabel`) & Aliases (`altLabel`) |
| --- | --- | --- |
| `doc_type` | Document genre | `政策制度` (`policy, 规章, 制度`), `合同协议` (`contract, agreement`), `报告` (`report, 汇报`), `会议纪要` (`minutes, 纪要`), `操作手册` (`manual, SOP, 指南`) |
| `confidentiality` | Security tier | `公开` (`public`), `内部` (`internal`), `秘密` (`confidential`), `机密` (`secret`) |
| `lifecycle_status` | Validity state | `现行有效` (`active, effective`), `部分修订` (`amended`), `已废止` (`superseded, obsolete`) |
| `retention_period` | Records retention | `永久` (`permanent`), `30年` (`30y`), `10年` (`10y`), `短期` (`short_term`) |

## 3. Minimal Baseline Document Profile (`DCTERMS` + Archival Core)
| `key` | `label` | `type` | Extraction / Usage Notes |
| --- | --- | --- | --- |
| `doc_number` | 文件编号 / 档号 | `text` | Official document code or archival identifier as printed |
| `doc_type` | 文档类型 | `tags` | Bind to `doc_type` vocabulary |
| `issuer` | 责任者 / 发文方 | `parties` | Issuing department, organization, or author entity |
| `effective_date` | 生效日期 | `date` | ISO `YYYY-MM-DD`; leave empty if unstated |
| `expiry_date` | 失效 / 到期日期 | `date` | ISO `YYYY-MM-DD`; leave empty if open-ended |
| `confidentiality` | 密级 | `tags` | Bind to `confidentiality` vocabulary |
| `lifecycle_status` | 有效状态 | `tags` | Bind to `lifecycle_status` vocabulary |
| `supersedes_doc` | 替代 / 废止文号 | `text` | Explicit reference to replaced document code, if stated |
