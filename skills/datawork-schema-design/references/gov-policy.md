# Government & Enterprise Policy Reference (GB/T 9704 + DA/T 46 + Akoma Ntoso)

Use this reference for official communications, regulatory directives, corporate governance policies, and compliance libraries.

## 1. Standard Document Types (`GB/T 9704` & Enterprise Governance)
Recommended canonical values for `doc_type` vocabulary:
- Official document genres (`GB/T 9704`): `决议`, `决定`, `命令`, `公报`, `公告`, `通告`, `意见`, `通知`, `通报`, `报告`, `请示`, `批复`, `议案`, `函`, `纪要`
- Corporate policy hierarchy: `章程` (`charter`), `管理办法` (`policy, 制度`), `实施细则` (`guidelines, 细则`), `操作规程` (`SOP, 规程`), `合规指引` (`compliance_guide`)

## 2. Standard Profile Fields (`DA/T 46` + `Akoma Ntoso`)
| `key` | `label` | `type` | Recommended Extraction Instructions |
| --- | --- | --- | --- |
| `doc_number` | 发文字号 | `text` | Extract exact issuing code (e.g., `XX司发〔2026〕12号`); omit if absent |
| `doc_type` | 文种 / 制度层级 | `tags` | Match canonical values from `doc_type` vocabulary |
| `issuer` | 发文机关 / 归口部门 | `parties` | Issuing authority or owning department |
| `recipients` | 主送 / 适用范围 | `parties` | Target organizations, roles, or business units |
| `issue_date` | 成文 / 签发日期 | `date` | ISO `YYYY-MM-DD` from sign-off line |
| `effective_date` | 施行 / 生效日期 | `date` | ISO `YYYY-MM-DD`; distinguish from issue date when explicitly stated |
| `expiry_date` | 有效期至 / 废止日期 | `date` | ISO `YYYY-MM-DD` if fixed validity term is specified |
| `policy_status` | 现行状态 | `tags` | `现行有效`, `修订中`, `已废止`, `试行` |
| `supersedes_doc` | 废止 / 替代文号 | `text` | Exact document number(s) explicitly repealed or replaced |
| `confidentiality` | 密级 | `tags` | `公开`, `内部`, `秘密`, `机密` |
| `retention_period` | 保管期限 | `tags` | `永久`, `30年`, `10年` |

## 3. Recommended `.dwmeta.yaml` Directory Mapping Example
```yaml
tags:
  confidentiality: 内部
path_rules:
  - pattern: "现行制度/**"
    tags:
      policy_status: 现行有效
  - pattern: "历史废止/**"
    tags:
      policy_status: 已废止
```
