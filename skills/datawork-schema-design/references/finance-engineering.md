# Financial Reports & Engineering/Technical Docs Reference (XBRL + IEC 61355 + ISO 82045 + DITA)

Choose the matching subsection below; do not mix financial and engineering fields in one profile unless the knowledge base deliberately holds both.

## A. Financial Reports, Audits & Research (`XBRL` + `Schema.org Report`)
Recommended `doc_type` values: `年度报告` (`annual_report, 年报`), `半年度报告` (`interim_report, 半年报`), `季度报告` (`quarterly_report`), `审计报告` (`audit_report`), `招股说明书` (`prospectus`), `研究报告` (`research_report`).

| `key` | `label` | `type` | `unit` | Recommended Extraction Instructions |
| --- | --- | --- | --- | --- |
| `issuer` | 报告主体 / 上市公司 | `parties` | — | Legal entity name (and ticker if printed) |
| `doc_type` | 报告类型 | `tags` | — | Match `doc_type` vocabulary |
| `fiscal_period` | 报告期 | `text` | — | Canonical period (`2025`, `2025-H1`, `2025-Q3`) |
| `accounting_scope` | 报表口径 | `tags` | — | `合并口径` (`consolidated`), `母公司口径` (`standalone`) |
| `currency` | 报告币种 | `tags` | — | `CNY`, `USD`, `HKD` |
| `revenue` | 营业收入 | `number` | `CNY` | Numeric figure matching `accounting_scope` and `fiscal_period` |
| `net_profit_parent` | 归母净利润 | `number` | `CNY` | Net profit attributable to parent shareholders |
| `publish_date` | 披露日期 | `date` | — | ISO `YYYY-MM-DD` |

## B. Engineering Drawings, Specs & SOPs (`IEC 61355` + `ISO 82045` + `DITA`)
Recommended `doc_type` values: `设计图纸` (`drawing, blueprint`), `BOM清单` (`BOM, 明细表`), `技术规范` (`specification, 规范`), `检测报告` (`test_report`), `SOP操作规程` (`SOP, task`), `排障手册` (`troubleshooting`), `概念说明` (`concept`).

| `key` | `label` | `type` | Recommended Extraction Instructions |
| --- | --- | --- | --- |
| `doc_code` | 图号 / 文档编号 | `text` | Exact drawing number or specification code from title block |
| `doc_type` | 技术文档类型 | `tags` | Match `doc_type` vocabulary (aligns with `IEC 61355` / `DITA`) |
| `project_code` | 项目 / 产品型号 | `text` | Project, product line, or equipment model identifier |
| `discipline` | 专业类别 | `tags` | e.g., `电气`, `机械`, `土建`, `工艺`, `软件`, `质量` |
| `revision_label` | 工程版次 | `text` | Revision code from title block (e.g., `Rev C`, `V2.1`) |
| `effective_date` | 发布 / 出图日期 | `date` | ISO `YYYY-MM-DD` |
| `lifecycle_status` | 受控状态 | `tags` | `草案`, `审定发布`, `变更中`, `作废` |
