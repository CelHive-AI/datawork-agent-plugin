const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,95}$/
const SCOPE_TYPES = new Set(['organization', 'knowledge_base', 'conversation_path'])

function requirePluginId(value) {
  if (!value || !PLUGIN_ID_RE.test(value)) {
    throw Error('A valid plugin ID is required (e.g. jev-evaluation, ontology-builder, data-chart-tool-use)')
  }
  return value
}

function parseBoolFlag(raw, label) {
  if (raw === undefined) return undefined
  const v = String(raw).trim().toLowerCase()
  if (v === 'true' || v === '1' || v === 'yes') return true
  if (v === 'false' || v === '0' || v === 'no') return false
  throw Error(`--${label} must be true or false`)
}

function parseNullableInt(raw, label) {
  if (raw === undefined) return undefined
  const v = String(raw).trim().toLowerCase()
  if (v === 'none' || v === 'null') return null
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1) throw Error(`--${label} must be a positive integer or "none"`)
  return n
}

function parseIntList(raw, label) {
  if (!raw) return []
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const n = Number(s)
      if (!Number.isInteger(n) || n < 1) throw Error(`Invalid model ID "${s}" in --${label}`)
      return n
    })
}

export async function handleOrgCommand(client, sub) {
  if (sub === 'list') return client.get('organizations')
  throw Error('Use dw org list')
}

export async function handleModelCommand(client, sub, _args, options) {
  if (sub === 'list') {
    const qs = options.capability ? `?capability=${encodeURIComponent(options.capability)}` : ''
    return client.get(`models${qs}`)
  }
  throw Error('Use dw model list [--capability <cap>]')
}

export async function handlePluginCommand(client, sub, args, options) {
  if (sub === 'list') {
    return client.get('plugins')
  }

  if (sub === 'get') {
    const pluginId = requirePluginId(args[0])
    return client.get(`plugins/${encodeURIComponent(pluginId)}`)
  }

  if (['install', 'enable', 'disable', 'rollback'].includes(sub)) {
    const pluginId = requirePluginId(args[0])
    if ((sub === 'disable' || sub === 'rollback') && !options.confirm) {
      throw Error(`dw plugin ${sub} requires --confirm`)
    }
    return client.patch(`plugins/${encodeURIComponent(pluginId)}`, { action: sub })
  }

  if (sub === 'tenant') {
    const [action, pluginIdRaw] = args
    if (!['enable', 'disable'].includes(action)) {
      throw Error('Use dw plugin tenant enable|disable <plugin-id> [--org <contract-org-id>]')
    }
    const pluginId = requirePluginId(pluginIdRaw)
    return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
      action: action === 'enable' ? 'enable_tenant' : 'disable_tenant',
      ...(options.org ? { contractOrganizationId: options.org } : {})
    })
  }

  if (sub === 'scope') {
    const [action, pluginIdRaw] = args
    if (!['enable', 'disable'].includes(action)) {
      throw Error('Use dw plugin scope enable|disable <plugin-id> --scope-type organization|knowledge_base|conversation_path --scope-id <id>')
    }
    const pluginId = requirePluginId(pluginIdRaw)
    const scopeType = options['scope-type']
    const scopeId = options['scope-id']
    if (!scopeType || !SCOPE_TYPES.has(scopeType) || !scopeId) {
      throw Error('Specify --scope-type organization|knowledge_base|conversation_path and --scope-id <id>')
    }
    return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
      action: action === 'enable' ? 'enable_scope' : 'disable_scope',
      scopeType,
      scopeId
    })
  }

  if (sub === 'config') {
    const pluginId = requirePluginId(args[0])
    if (options.permissions !== undefined) {
      const permissions = String(options.permissions).split(',').map((s) => s.trim()).filter(Boolean)
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_permissions',
        permissions
      })
    }
    if (options['drafting-model'] !== undefined || options['review-model'] !== undefined) {
      const draftingModelId = parseNullableInt(options['drafting-model'], 'drafting-model')
      const reviewModelId = parseNullableInt(options['review-model'], 'review-model')
      const summaryModelId = parseNullableInt(options['summary-model'], 'summary-model')
      if (!draftingModelId || !reviewModelId) {
        throw Error('Specify both --drafting-model <id> and --review-model <id>')
      }
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_contract_models',
        draftingModelId,
        reviewModelId,
        ...(summaryModelId !== undefined ? { summaryModelId } : {})
      })
    }
    if (options['contract-access'] !== undefined) {
      const contractAccess = JSON.parse(options['contract-access'])
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_contract_access',
        contractAccess
      })
    }
    if (options['contract-org'] !== undefined) {
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_contract_case',
        contractOrganizationId: options['contract-org']
      })
    }
    if (options.model !== undefined) {
      const modelId = parseNullableInt(options.model, 'model')
      if (!modelId) throw Error('--model must be a positive integer')
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_model',
        modelId
      })
    }
    const jevSettings = {
      ...(parseBoolFlag(options['jev-enabled'], 'jev-enabled') !== undefined ? { enabled: parseBoolFlag(options['jev-enabled'], 'jev-enabled') } : {}),
      ...(options.mode ? { mode: options.mode } : {}),
      ...(parseBoolFlag(options['evidence-gate'], 'evidence-gate') !== undefined ? { evidenceGate: parseBoolFlag(options['evidence-gate'], 'evidence-gate') } : {}),
      ...(parseBoolFlag(options['citation-check'], 'citation-check') !== undefined ? { citationCheck: parseBoolFlag(options['citation-check'], 'citation-check') } : {}),
      ...(parseBoolFlag(options.rerank, 'rerank') !== undefined ? { rerank: parseBoolFlag(options.rerank, 'rerank') } : {}),
      ...(parseBoolFlag(options['label-verify'], 'label-verify') !== undefined ? { labelVerify: parseBoolFlag(options['label-verify'], 'label-verify') } : {}),
      ...(parseBoolFlag(options['faq-quality-eval'], 'faq-quality-eval') !== undefined ? { faqQualityEval: parseBoolFlag(options['faq-quality-eval'], 'faq-quality-eval') } : {}),
      ...(options['policy-version'] ? { policyVersion: options['policy-version'] } : {})
    }
    if (Object.keys(jevSettings).length > 0) {
      return client.patch(`plugins/${encodeURIComponent(pluginId)}`, {
        action: 'configure_jev',
        settings: jevSettings
      })
    }
    throw Error('Provide plugin configuration flags (--permissions, --model, --drafting-model/--review-model, --contract-org, --contract-access, or JEV flags)')
  }

  if (sub === 'chart') {
    const [action, arg1] = args
    if (action === 'get') {
      return client.get('plugins/data-chart-tool-use/config')
    }
    if (action === 'verify-model') {
      const modelId = parseNullableInt(arg1 ?? options.model, 'model')
      if (!modelId) throw Error('Use dw plugin chart verify-model <model-id>')
      return client.patch('plugins/data-chart-tool-use/config', { action: 'verify_model', modelId })
    }
    if (action === 'set-platform') {
      const allowedModelIds = parseIntList(options['allowed-models'], 'allowed-models')
      const defaultModelId = parseNullableInt(options['default-model'] ?? 'none', 'default-model')
      const fallbackModelId = parseNullableInt(options['fallback-model'] ?? 'none', 'fallback-model')
      return client.patch('plugins/data-chart-tool-use/config', {
        action: 'configure_platform',
        allowedModelIds,
        defaultModelId,
        fallbackModelId
      })
    }
    if (action === 'set-tenant') {
      const intentModelId = parseNullableInt(options['intent-model'] ?? 'none', 'intent-model')
      const allowFallback = parseBoolFlag(options['allow-fallback'] ?? 'true', 'allow-fallback')
      const minimumGroupSize = options['min-group-size'] !== undefined ? Number(options['min-group-size']) : 5
      if (!Number.isInteger(minimumGroupSize) || minimumGroupSize < 3 || minimumGroupSize > 100) {
        throw Error('--min-group-size must be an integer between 3 and 100')
      }
      return client.patch('plugins/data-chart-tool-use/config', {
        action: 'configure_tenant',
        intentModelId,
        allowFallback,
        minimumGroupSize
      })
    }
    throw Error('Use dw plugin chart get|verify-model|set-platform|set-tenant')
  }

  if (sub === 'datadoctor') {
    const [action] = args
    if (action !== 'status') throw Error('Use dw plugin datadoctor status [--probe]')
    return options.probe
      ? client.send('plugins/datadoctor/status', {})
      : client.get('plugins/datadoctor/status')
  }

  if (sub === 'semantica') {
    const [action] = args
    if (!options.org) throw Error('Use dw plugin semantica status|enable|disable --org <organization-id>')
    const orgId = encodeURIComponent(options.org)
    if (action === 'status') {
      return client.get(`organizations/${orgId}/semantica/config`)
    }
    if (action === 'enable' || action === 'disable') {
      return client.patch(`organizations/${orgId}/semantica/config`, { enabled: action === 'enable' })
    }
    throw Error('Use dw plugin semantica status|enable|disable --org <organization-id>')
  }

  throw Error('Use dw plugin list|get|install|enable|disable|rollback|config|tenant|scope|chart|datadoctor|semantica')
}
