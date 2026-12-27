const FAQ_STATUSES = new Set(['draft', 'pending', 'published', 'archived'])
const FAQ_ACTIONS = new Set(['publish', 'archive', 'restore', 'merge-alias'])

function requireFaqId(value) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 1) throw Error('A valid positive FAQ numeric ID is required')
  return n
}

export async function handleFaqCommand(client, sub, args, options) {
  if (sub === 'list') {
    const params = new URLSearchParams()
    if (options.org) params.set('organization_id', options.org)
    if (options.status) {
      if (!FAQ_STATUSES.has(options.status)) throw Error('Use --status draft|pending|published|archived')
      params.set('status', options.status)
    }
    if (options.query) params.set('q', options.query)
    if (options.limit) {
      const n = Number(options.limit)
      if (!Number.isInteger(n) || n < 1 || n > 200) throw Error('--limit must be an integer from 1 to 200')
      params.set('limit', String(n))
    }
    const qs = params.toString()
    return client.get(`faq${qs ? `?${qs}` : ''}`)
  }

  if (sub === 'get') {
    const id = requireFaqId(args[0])
    return client.get(`faq/${id}`)
  }

  if (sub === 'add') {
    if (!options.org || !options.question || !options.answer) {
      throw Error('Use dw faq add --org <organization-id> --question <text> --answer <text> [--alias <text>...] [--tag <text>...] [--status draft|pending]')
    }
    if (options.status && !['draft', 'pending'].includes(options.status)) {
      throw Error('dw faq add supports --status draft|pending (use dw faq update <id> --action publish to publish)')
    }
    return client.send('faq', {
      organization_id: options.org,
      question: options.question,
      answer: options.answer,
      ...(options.alias?.length ? { aliases: options.alias } : {}),
      ...(options.tag?.length ? { tags: options.tag } : {}),
      ...(options.status ? { status: options.status } : {})
    })
  }

  if (sub === 'update') {
    const id = requireFaqId(args[0])
    if (options.action && !FAQ_ACTIONS.has(options.action)) {
      throw Error('Use --action publish|archive|restore|merge-alias')
    }
    if (options.status && !FAQ_STATUSES.has(options.status)) {
      throw Error('Use --status draft|pending|published|archived')
    }
    const payload = {
      ...(options.question !== undefined ? { question: options.question } : {}),
      ...(options.answer !== undefined ? { answer: options.answer } : {}),
      ...(options.alias?.length ? { aliases: options.alias } : {}),
      ...(options.tag?.length ? { tags: options.tag } : {}),
      ...(options.status ? { status: options.status } : {}),
      ...(options.action ? { action: options.action } : {})
    }
    if (!Object.keys(payload).length) {
      throw Error('Provide at least one field to update (--question, --answer, --alias, --tag, --status, or --action)')
    }
    return client.patch(`faq/${id}`, payload)
  }

  if (sub === 'delete') {
    const id = requireFaqId(args[0])
    if (!options.confirm) throw Error('dw faq delete requires --confirm')
    return client.del(`faq/${id}`)
  }

  throw Error('Use dw faq list|get|add|update|delete')
}
