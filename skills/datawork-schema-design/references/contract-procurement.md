# Contracts, Tenders & Procurement Reference (FIBO + OASIS UBL 2.1/2.3)

Use this reference for legal agreements, supplier management, procurement dossiers, bidding documents, and fulfillment records.

## 1. Standard Document Types (`OASIS UBL` + `FIBO Contracts`)
Recommended canonical values for `doc_type` vocabulary:
- Agreements (`FIBO`): `主合同` (`master_contract, 主协议`), `采购合同` (`purchase_contract, PO合同`), `销售合同` (`sales_contract`), `补充协议` (`amendment, 补充合同`), `保密协议` (`NDA`), `框架协议` (`framework_agreement`), `附件` (`schedule, annex`)
- Procurement & fulfillment (`UBL`): `招标文件` (`tender, RFP, RFQ`), `投标文件` (`bid, proposal`), `中标通知书` (`award_notice`), `采购订单` (`purchase_order, PO`), `验收单` (`receipt_advice, 验收报告`), `发票` (`invoice`), `对账单` (`statement`)

## 2. Standard Profile Fields
| `key` | `label` | `type` | `unit` | Recommended Extraction Instructions |
| --- | --- | --- | --- | --- |
| `contract_no` | 合同 / 标段编号 | `text` | — | Exact agreement, project, or tender code |
| `doc_type` | 业务单据类型 | `tags` | — | Match `doc_type` vocabulary |
| `parties` | 合同主体 / 相对方 | `parties` | — | Full legal names of buyer/party A and supplier/party B |
| `counterparty` | 核心相对方 | `parties` | — | External vendor/customer legal name for fast filtering |
| `contract_amount` | 合同 / 报价金额 | `number` | `CNY` | Numeric total tax-inclusive amount in base currency; leave empty if framework rate-card only |
| `currency` | 币种 | `tags` | — | ISO 4217 code (`CNY`, `USD`, `EUR`, `HKD`) |
| `sign_date` | 签署日期 | `date` | — | ISO `YYYY-MM-DD` from execution/signature block |
| `effective_date` | 生效日期 | `date` | — | ISO `YYYY-MM-DD` |
| `expiry_date` | 到期 / 截止日期 | `date` | — | ISO `YYYY-MM-DD` (contract expiry or bid deadline) |
| `payment_terms` | 付款节点与账期 | `text` | — | Concise factual summary of milestone percentages and net days |
| `region` | 业务区域 | `tags` | — | Bind to organization `region` vocabulary |
| `parent_contract_no` | 关联主合同编号 | `text` | — | Populate for amendments, annexes, orders, or acceptance sheets |
