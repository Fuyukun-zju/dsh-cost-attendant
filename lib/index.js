/**
 * dsh-turn-cost-inline — Host half.
 *
 * Responsibilities:
 *   1. Declare the plugin Config (root-level volatile) so the price table can
 *      be read and written through `configForms` and persisted by
 *      `config-editor` into the profile's `cordis.patch.yml`.
 *   2. Register a session projection that folds every durable
 *      `assistant/message` usage sample into compact per-turn / per-route
 *      buckets. The client reads it with `useProjection('turnCost')`, so the
 *      plugin never needs an HTTP request or a second model call.
 *
 * The projection is intentionally tolerant: missing cache buckets count as 0,
 * missing totalTokens is ignored, and interrupted assistant messages still
 * contribute whatever usage the provider reported.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'

export const name = 'cost-attendant'
export const inject = ['sessionProjections']

const DEEPSEEK_PEAK_RULES = [
  { label: '高峰', days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', multiplier: 2 },
  { label: '高峰', days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00', multiplier: 2 },
]

const cloneRules = rules => (Array.isArray(rules)
  ? rules.map(rule => ({
      label: typeof rule.label === 'string' ? rule.label : '高峰',
      days: Array.isArray(rule.days) ? rule.days.filter(day => Number.isFinite(day)) : [1, 2, 3, 4, 5],
      start: typeof rule.start === 'string' ? rule.start : '09:00',
      end: typeof rule.end === 'string' ? rule.end : '12:00',
      multiplier: Number.isFinite(rule.multiplier) ? rule.multiplier : 2,
    }))
  : [])

const deepseekModel = (model, label) => ({
  model,
  provider: '',
  label,
  input: 1,
  cacheRead: 0.02,
  cacheWrite: 0,
  output: 4,
  rules: cloneRules(DEEPSEEK_PEAK_RULES),
})

const DEFAULT_MODELS = [
  deepseekModel('deepseek-flash', 'DeepSeek Flash（官方价）'),
  deepseekModel('deepseek-v4.1-flash-1214', 'DeepSeek V4.1 Flash（官方价）'),
  {
    model: 'qwen4-max',
    provider: '',
    label: 'Qwen4-Max',
    input: 10,
    cacheRead: 0.5,
    cacheWrite: 0,
    output: 30,
    rules: [],
  },
  {
    model: 'kimi-k3.1-pro',
    provider: '',
    label: 'Kimi K3.1 Pro',
    input: 13,
    cacheRead: 1.3,
    cacheWrite: 0,
    output: 68,
    rules: [],
  },
  {
    model: 'glm-5.4',
    provider: '',
    label: 'GLM-5.4',
    input: 8,
    cacheRead: 2,
    cacheWrite: 0,
    output: 28,
    rules: [],
  },
  {
    model: 'MiniMax/MiniMax-M4',
    provider: '',
    label: 'MiniMax-M4',
    input: 5,
    cacheRead: 0.5,
    cacheWrite: 0,
    output: 20,
    rules: [],
  },
]

const ruleSchema = () => z.object({
  label: z.string().default('高峰'),
  days: z.array(z.number()).default([1, 2, 3, 4, 5]),
  start: z.string().default('09:00'),
  end: z.string().default('12:00'),
  multiplier: z.number().default(2),
})

const modelSchema = () => z.object({
  model: z.string().required(),
  provider: z.string().default(''),
  label: z.string().default(''),
  input: z.number().default(0),
  cacheRead: z.number().default(0),
  cacheWrite: z.number().default(0),
  output: z.number().default(0),
  rules: z.array(ruleSchema()).default([]),
})

/**
 * Root-level volatile Config. Every price-table write goes through one atomic
 * `form.mutate` from the client; the config editor persists it into the
 * profile's `cordis.patch.yml` under the entry id `turn-cost`.
 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  currency: z.string().default('¥'),
  perTokens: z.number().default(1000000),
  decimals: z.number().default(4),
  tzOffset: z.number().default(8),
  models: z.array(modelSchema()).default(DEFAULT_MODELS),
}).volatile()

const groupSchema = zod.object({
  provider: zod.string(),
  model: zod.string(),
  input: zod.number().nonnegative(),
  cacheRead: zod.number().nonnegative(),
  cacheWrite: zod.number().nonnegative(),
  output: zod.number().nonnegative(),
  samples: zod.number().int().nonnegative(),
  firstTime: zod.number(),
  lastTime: zod.number(),
})

const childSchema = zod.object({
  id: zod.string(),
  mode: zod.string(),
  name: zod.string(),
  label: zod.string(),
  createdAt: zod.number(),
})

const turnSchema = zod.object({
  startTime: zod.number().nullable(),
  endTime: zod.number().nullable(),
  reason: zod.string(),
  interrupted: zod.boolean(),
  groups: zod.array(groupSchema),
  children: zod.array(childSchema),
})

const projectionSchema = zod.object({
  turns: zod.record(zod.string(), turnSchema),
  currentTurn: zod.number().nullable(),
})

const emptyTurn = () => ({
  startTime: null,
  endTime: null,
  reason: '',
  interrupted: false,
  groups: [],
  children: [],
})

function finiteCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function countOrZero(value) {
  return finiteCount(value) ? value : 0
}

function normalizeUsage(usage) {
  if (usage === null || typeof usage !== 'object') return null
  const fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  let present = false
  for (const field of fields) {
    if (finiteCount(usage[field])) {
      present = true
      break
    }
  }
  if (!present) return null
  return {
    input: countOrZero(usage.inputTokens),
    output: countOrZero(usage.outputTokens),
    cacheRead: countOrZero(usage.cacheReadTokens),
    cacheWrite: countOrZero(usage.cacheWriteTokens),
  }
}

function lastStreamUsage(stream) {
  if (!Array.isArray(stream)) return null
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record !== null && typeof record === 'object'
      && record.type === 'chunk' && record.chunk !== null && typeof record.chunk === 'object'
      && record.chunk.type === 'usage') {
      return record.chunk.usage ?? null
    }
  }
  return null
}

function routeOf(event) {
  const source = event && event.data && event.data.message && event.data.message.source
  return {
    provider: source && typeof source.provider === 'string' ? source.provider : '',
    model: source && typeof source.model === 'string' ? source.model : '',
  }
}

function latestTurnKey(turns) {
  let latest = null
  let latestNumber = -Infinity
  for (const key of Object.keys(turns)) {
    const value = Number(key)
    if (Number.isFinite(value) && value > latestNumber) {
      latestNumber = value
      latest = key
    }
  }
  return latest
}

function childOfCatalog(event) {
  const data = event && event.data && typeof event.data === 'object' ? event.data : {}
  if (typeof data.childId !== 'string' || data.childId === '') return null
  return {
    id: data.childId,
    mode: typeof data.mode === 'string' ? data.mode : 'unknown',
    name: typeof data.name === 'string' ? data.name : '',
    label: typeof data.label === 'string' ? data.label : '',
    createdAt: finiteCount(data.childCreatedAt) ? data.childCreatedAt : 0,
  }
}

/**
 * The `turnCost` session projection.
 *
 * State is plain JSON: `{ turns: { [turn]: { endTime, reason, interrupted, groups } } }`.
 * Each group aggregates one provider/model route inside a turn. The wire view
 * is the state itself, so unchanged events keep the same reference and cost no
 * downstream work.
 */
export const turnCostProjection = {
  key: 'turnCost',
  stateVersion: 2,
  stateSchema: projectionSchema,
  init: () => ({ turns: {}, currentTurn: null }),
  apply: (state, event) => {
    if (event.type === 'turn/start') {
      const data = event.data || {}
      const turnKey = String(data.turn)
      const previous = state.turns[turnKey] || emptyTurn()
      return {
        ...state,
        currentTurn: typeof data.turn === 'number' ? data.turn : state.currentTurn,
        turns: {
          ...state.turns,
          [turnKey]: {
            ...previous,
            startTime: event.time,
          },
        },
      }
    }
    if (event.type === 'assistant/message') {
      // Only surface-appended assistant messages are billed attempts. Fork /
      // replacement copies must not double-count historical usage.
      if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') return state
      const data = event.data || {}
      const usage = normalizeUsage(data.usage ?? lastStreamUsage(data.stream))
      if (usage === null) return state
      const turnKey = String(data.turn)
      const previous = state.turns[turnKey] || emptyTurn()
      const route = routeOf(event)
      let provider = route.provider
      let model = route.model
      const groups = previous.groups.slice()
      let index = groups.findIndex(group => group.provider === provider && group.model === model)
      if (index < 0 && provider === '' && model === '' && groups.length > 0) {
        const last = groups[groups.length - 1]
        provider = last.provider
        model = last.model
        index = groups.length - 1
      }
      if (index >= 0) {
        const current = groups[index]
        groups[index] = {
          ...current,
          input: current.input + usage.input,
          cacheRead: current.cacheRead + usage.cacheRead,
          cacheWrite: current.cacheWrite + usage.cacheWrite,
          output: current.output + usage.output,
          samples: current.samples + 1,
          lastTime: event.time,
        }
      } else {
        groups.push({
          provider,
          model,
          input: usage.input,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          output: usage.output,
          samples: 1,
          firstTime: event.time,
          lastTime: event.time,
        })
      }
      return {
        ...state,
        turns: {
          ...state.turns,
          [turnKey]: {
            ...previous,
            interrupted: previous.interrupted || data.interrupted === true,
            groups,
          },
        },
      }
    }
    if (event.type === 'subagent/catalog') {
      const child = childOfCatalog(event)
      if (child === null) return state
      const turnKey = state.currentTurn === null ? latestTurnKey(state.turns) : String(state.currentTurn)
      if (turnKey === null) return state
      const previous = state.turns[turnKey] || emptyTurn()
      if (previous.children.some(entry => entry.id === child.id)) return state
      return {
        ...state,
        turns: {
          ...state.turns,
          [turnKey]: {
            ...previous,
            children: [...previous.children, child],
          },
        },
      }
    }
    if (event.type === 'turn/end') {
      const data = event.data || {}
      const turnKey = String(data.turn)
      const previous = state.turns[turnKey] || emptyTurn()
      const reason = data.reason && typeof data.reason.kind === 'string' ? data.reason.kind : 'unknown'
      return {
        ...state,
        currentTurn: null,
        turns: {
          ...state.turns,
          [turnKey]: {
            ...previous,
            endTime: event.time,
            reason,
            interrupted: previous.interrupted || reason === 'aborted' || reason === 'interrupted',
          },
        },
      }
    }
    return state
  },
  wire: {
    viewSchema: projectionSchema,
    view: state => state,
    summary: false,
  },
}

/* ────────────────────────── 按来源统计（Host） ────────────────────────── */

const STATS_ROUTE = '/cost-attendant/api'
const USAGE_CACHE_VERSION = 1

function defaultUsageCacheFile() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'cost-attendant', 'usage-cache.json')
}

function configValue(value, fallback) {
  try {
    if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
      const resolved = value.get()
      return resolved === undefined ? fallback : resolved
    }
  } catch {
    // fall through to the raw value
  }
  return value === undefined ? fallback : value
}

function unwrapConfigSource(config) {
  let source = config
  try {
    if (source && typeof source === 'object' && typeof source.get === 'function') {
      const candidate = source.get()
      if (candidate && typeof candidate === 'object'
        && ('models' in candidate || 'perTokens' in candidate || 'currency' in candidate || 'tzOffset' in candidate)) {
        source = candidate
      }
    }
  } catch {
    // keep the original value
  }
  return source && typeof source === 'object' ? source : {}
}

function readCostConfig(config) {
  const source = unwrapConfigSource(config)
  let perTokens = Number(configValue(source.perTokens, 1000000))
  if (!Number.isFinite(perTokens) || perTokens <= 0) perTokens = 1000000
  let tzOffset = Number(configValue(source.tzOffset, 8))
  if (!Number.isFinite(tzOffset)) tzOffset = 8
  const models = configValue(source.models, DEFAULT_MODELS)
  return {
    perTokens,
    tzOffset,
    currency: String(configValue(source.currency, '¥') || '¥'),
    models: Array.isArray(models) ? models : DEFAULT_MODELS,
  }
}

function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

function wallClockOf(ms, tzOffset) {
  const date = new Date(ms + tzOffset * 3600000)
  return {
    weekday: date.getUTCDay(),
    minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
  }
}

function peakRuleMatches(rule, ms, tzOffset) {
  if (!rule || typeof rule !== 'object') return false
  const wall = wallClockOf(ms, tzOffset)
  const days = Array.isArray(rule.days) ? rule.days : []
  if (days.length > 0 && !days.includes(wall.weekday)) return false
  const start = parseClock(rule.start)
  const end = parseClock(rule.end)
  if (start === null || end === null || start === end) return false
  if (end < start) return wall.minutes >= start || wall.minutes < end
  return wall.minutes >= start && wall.minutes < end
}

/** DeepSeek Flash family: all versions share the same official price and peak rules. */
function isDeepseekFlashModel(model) {
  return /^deepseek-(?:v[\d.]+-)?flash(?:$|-)/i.test(String(model || '').trim())
}

// Historical local proxy routes that billed the same upstream account/key.
// `modlens-jiyuanlvdong` replays report provider=jiyuanlvdong; `native-video`
// forwarded to tokenrhythm.studio with JIYUANLVDONG_API_KEY.
const LEGACY_PROVIDER_ALIASES = {
  'native-video': 'jiyuanlvdong',
  'modlens-jiyuanlvdong': 'jiyuanlvdong',
}

function canonicalProvider(provider) {
  const raw = String(provider || '').trim()
  if (raw === '') return raw
  const mapped = LEGACY_PROVIDER_ALIASES[raw.toLowerCase()]
  return typeof mapped === 'string' ? mapped : raw
}

function findPriceEntry(models, provider, model) {
  const wantModel = String(model || '').trim().toLowerCase()
  const wantProvider = canonicalProvider(provider).toLowerCase()
  if (wantModel === '') return null
  const family = isDeepseekFlashModel(model)
  let exact = null
  let official = null
  let officialFamily = null
  for (const entry of Array.isArray(models) ? models : []) {
    if (!entry) continue
    const entryModel = String(entry.model || '').trim().toLowerCase()
    const entryProvider = String(entry.provider || '').trim().toLowerCase()
    if (entryModel === wantModel) {
      if (entryProvider !== '' && wantProvider !== '' && entryProvider === wantProvider) {
        if (exact === null) exact = entry
      } else if (entryProvider === '' && official === null) {
        official = entry
      }
      continue
    }
    if (family && entryProvider === '' && isDeepseekFlashModel(entry.model)) {
      if (entryModel === 'deepseek-flash') officialFamily = entry
      else if (officialFamily === null) officialFamily = entry
    }
  }
  return exact || official || officialFamily
}

function costOfSample(entry, sample, cfg) {
  if (!entry) return null
  let { input, cacheRead, cacheWrite, output } = {
    input: Number(entry.input) || 0,
    cacheRead: Number(entry.cacheRead) || 0,
    cacheWrite: Number(entry.cacheWrite) || 0,
    output: Number(entry.output) || 0,
  }
  const rules = Array.isArray(entry.rules) ? entry.rules : []
  let multiplier = 1
  for (const rule of rules) {
    if (peakRuleMatches(rule, sample.time, cfg.tzOffset)) {
      const value = Number(rule.multiplier)
      if (Number.isFinite(value) && value > 0) multiplier = value
    }
  }
  input *= multiplier
  cacheRead *= multiplier
  cacheWrite *= multiplier
  output *= multiplier
  return (sample.input * input + sample.cacheRead * cacheRead + sample.cacheWrite * cacheWrite + sample.output * output) / cfg.perTokens
}

/** Fold durable assistant/message usage events into compact per-sample rows. */
function foldSessionUsage(events, inheritedEventCount = 0, sessionId = '') {
  const turnEnd = new Map()
  if (Array.isArray(events)) {
    for (const event of events) {
      if (event && event.type === 'turn/end' && event.data && Number.isFinite(event.data.turn)) {
        turnEnd.set(event.data.turn, event.time)
      }
    }
  }
  const samples = []
  if (!Array.isArray(events)) return samples
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    if (Number.isFinite(event.seq) && Number.isFinite(inheritedEventCount) && event.seq < inheritedEventCount) continue
    if (event.type !== 'assistant/message') continue
    if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') continue
    const data = event.data || {}
    const usage = normalizeUsage(data.usage ?? lastStreamUsage(data.stream))
    if (usage === null) continue
    const source = (data.message && data.message.source) || {}
    const time = turnEnd.has(data.turn) ? turnEnd.get(data.turn) : event.time
    samples.push({
      sessionId: typeof sessionId === 'string' ? sessionId : '',
      provider: typeof source.provider === 'string' ? source.provider : '',
      model: typeof source.model === 'string' ? source.model : '',
      time: Number.isFinite(time) ? time : 0,
      input: usage.input,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite,
      output: usage.output,
    })
  }
  return samples
}

/** Aggregate samples per provider and provider+model, priced with the live config. */
function aggregateUsageSamples(samples, cfg) {
  const providers = new Map()
  const totals = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, samples: 0, cost: 0, unknownSamples: 0, sessions: new Set() }
  const usedSessions = new Set()
  let minTime = Infinity
  let maxTime = -Infinity
  for (const sample of samples) {
    if (!sample) continue
    const providerKey = canonicalProvider(sample.provider || '')
    const modelKey = sample.model || ''
    const sessionId = typeof sample.sessionId === 'string' ? sample.sessionId : ''
    let provider = providers.get(providerKey)
    if (!provider) {
      provider = {
        provider: providerKey,
        input: 0, cacheRead: 0, cacheWrite: 0, output: 0,
        samples: 0, cost: 0, unknownSamples: 0, sessions: new Set(),
        models: new Map(),
      }
      providers.set(providerKey, provider)
    }
    let model = provider.models.get(modelKey)
    if (!model) {
      model = {
        model: modelKey,
        input: 0, cacheRead: 0, cacheWrite: 0, output: 0,
        samples: 0, cost: 0, unknownSamples: 0, sessions: new Set(),
      }
      provider.models.set(modelKey, model)
    }
    const entry = findPriceEntry(cfg.models, providerKey, modelKey)
    const cost = costOfSample(entry, sample, cfg)
    const add = (target) => {
      target.input += sample.input
      target.cacheRead += sample.cacheRead
      target.cacheWrite += sample.cacheWrite
      target.output += sample.output
      target.samples += 1
      if (sessionId !== '') target.sessions.add(sessionId)
      if (cost === null) target.unknownSamples += 1
      else target.cost += cost
    }
    add(provider)
    add(model)
    add(totals)
    if (sessionId !== '') {
      usedSessions.add(sessionId)
      totals.sessions.add(sessionId)
    }
    if (sample.time > 0) {
      if (sample.time < minTime) minTime = sample.time
      if (sample.time > maxTime) maxTime = sample.time
    }
  }
  const toCount = (target) => {
    const { sessions, ...rest } = target
    return { ...rest, sessions: sessions instanceof Set ? sessions.size : 0 }
  }
  const providerList = Array.from(providers.values()).map(provider => ({
    ...toCount(provider),
    models: Array.from(provider.models.values()).map(toCount),
  }))
  providerList.sort((left, right) => right.cost - left.cost || right.samples - left.samples || String(left.provider).localeCompare(String(right.provider)))
  for (const provider of providerList) {
    provider.models.sort((left, right) => right.cost - left.cost || right.samples - left.samples || String(left.model).localeCompare(String(right.model)))
  }
  return {
    providers: providerList,
    totals: { ...toCount(totals), sessions: usedSessions.size },
    timeRange: minTime === Infinity ? null : { from: minTime, to: maxTime },
  }
}

function collectProviderLabels(ctx) {
  const labels = {}
  try {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : null
    if (llm && typeof llm.listConfigurableProviders === 'function') {
      const list = llm.listConfigurableProviders()
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item.provider === 'string' && typeof item.displayName === 'string' && item.displayName !== '') {
            labels[item.provider] = item.displayName
          }
        }
      }
    }
    if (llm && typeof llm.listProviders === 'function') {
      const list = llm.listProviders()
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item.id === 'string' && typeof item.name === 'string' && item.name !== '' && !labels[item.id]) {
            labels[item.id] = item.name
          }
        }
      }
    }
  } catch {
    // provider labels are optional decoration
  }
  return labels
}

/**
 * Lazily scans every session through the Host `sessionQuery` service, caches
 * per-session samples by persistence revision, and re-prices cached samples
 * with the current live Config on each request.
 */
function createUsageStats(ctx, getConfig, options = {}) {
  const sessionCache = new Map()
  const cacheFile = options && typeof options.cacheFile === 'string' ? options.cacheFile : defaultUsageCacheFile()
  let aggregate = null
  let samples = []
  let sessionsTotal = 0
  let scannedAt = 0
  let building = null
  let progress = { done: 0, total: 0 }
  let lastError = ''
  let cacheLoaded = false

  function collectSamples() {
    const collected = []
    for (const entry of sessionCache.values()) {
      if (!entry || !Array.isArray(entry.samples)) continue
      for (const sample of entry.samples) collected.push(sample)
    }
    return collected
  }

  function saveCache() {
    if (cacheFile === '') return
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
      const payload = {
        version: USAGE_CACHE_VERSION,
        savedAt: Date.now(),
        scannedAt,
        sessionsTotal,
        sessions: Object.fromEntries(Array.from(sessionCache.entries()).map(([id, entry]) => [
          id,
          { revKey: entry.revKey, samples: entry.samples },
        ])),
      }
      const tmp = cacheFile + '.' + process.pid + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      fs.renameSync(tmp, cacheFile)
    } catch {
      // The cache is an optimization; a read-only or full disk must not break stats.
    }
  }

  function ensureCacheLoaded() {
    if (cacheLoaded) return
    cacheLoaded = true
    if (cacheFile === '') return
    try {
      if (!fs.existsSync(cacheFile)) return
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
      if (!parsed || parsed.version !== USAGE_CACHE_VERSION || !parsed.sessions || typeof parsed.sessions !== 'object') return
      for (const [id, entry] of Object.entries(parsed.sessions)) {
        if (!entry || typeof entry.revKey !== 'string' || !Array.isArray(entry.samples)) continue
        const validSamples = []
        for (const sample of entry.samples) {
          if (!sample || typeof sample !== 'object') continue
          const input = Number(sample.input)
          const cacheRead = Number(sample.cacheRead)
          const cacheWrite = Number(sample.cacheWrite)
          const output = Number(sample.output)
          const time = Number(sample.time)
          if (![input, cacheRead, cacheWrite, output].every(Number.isFinite)) continue
          validSamples.push({
            sessionId: typeof sample.sessionId === 'string' ? sample.sessionId : id,
            provider: typeof sample.provider === 'string' ? sample.provider : '',
            model: typeof sample.model === 'string' ? sample.model : '',
            time: Number.isFinite(time) ? time : 0,
            input,
            cacheRead,
            cacheWrite,
            output,
          })
        }
        sessionCache.set(id, { revKey: entry.revKey, samples: validSamples })
      }
      sessionsTotal = Number.isFinite(Number(parsed.sessionsTotal)) ? Number(parsed.sessionsTotal) : sessionCache.size
      scannedAt = Number.isFinite(Number(parsed.scannedAt)) ? Number(parsed.scannedAt) : 0
      if (sessionCache.size > 0) {
        samples = collectSamples()
        aggregate = resultPayload()
      }
    } catch {
      // Ignore a torn or incompatible cache and let the next refresh rebuild it.
      sessionCache.clear()
    }
  }

  function resultPayload(extra = {}) {
    const cfg = readCostConfig(typeof getConfig === 'function' ? getConfig() : undefined)
    const folded = aggregateUsageSamples(samples, cfg)
    return {
      ok: true,
      status: 'ready',
      generatedAt: Date.now(),
      scannedAt,
      sessions: sessionsTotal,
      sessionsWithUsage: folded.totals.sessions,
      ...folded,
      providerLabels: collectProviderLabels(ctx),
      ...extra,
    }
  }

  async function rebuild() {
    ensureCacheLoaded()
    const sq = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null
    if (!sq || typeof sq.listSessions !== 'function' || typeof sq.readSession !== 'function') {
      throw new Error('会话查询服务不可用')
    }
    const records = await sq.listSessions()
    const revisions = new Map()
    const persistence = typeof ctx.get === 'function' ? ctx.get('sessionPersistence') : null
    if (persistence && typeof persistence.list === 'function') {
      try {
        const snaps = await persistence.list()
        for (const snap of Array.isArray(snaps) ? snaps : []) {
          if (snap && snap.header && snap.header.id) revisions.set(snap.header.id, String(snap.revision ?? ''))
        }
      } catch {
        // revisions are only a cache optimization
      }
    }
    const seen = new Set()
    const list = Array.isArray(records) ? records : []
    const total = list.length
    let done = 0
    progress = { done: 0, total }
    for (const record of list) {
      const header = record && record.header ? record.header : {}
      const id = header.id
      if (!id) { done += 1; progress = { done, total }; continue }
      seen.add(id)
      const live = record.live === true
      const revKey = `${live ? 'live' : 'persisted'}:${revisions.get(id) ?? ''}`
      const cached = sessionCache.get(id)
      if (!live && cached && cached.revKey === revKey) {
        done += 1
        progress = { done, total }
        continue
      }
      try {
        const snapshot = await sq.readSession(id)
        const events = snapshot && Array.isArray(snapshot.events) ? snapshot.events : []
        const inherited = snapshot && Number.isFinite(snapshot.inheritedEventCount) ? snapshot.inheritedEventCount : 0
        const list = foldSessionUsage(events, inherited, id)
        sessionCache.set(id, { revKey, samples: list })
      } catch {
        if (!cached) sessionCache.set(id, { revKey, samples: [] })
      }
      done += 1
      progress = { done, total }
    }
    for (const id of Array.from(sessionCache.keys())) {
      if (!seen.has(id)) sessionCache.delete(id)
    }
    samples = collectSamples()
    sessionsTotal = total
    scannedAt = Date.now()
    lastError = ''
    aggregate = resultPayload()
    saveCache()
  }

  function start() {
    if (building !== null) return
    lastError = ''
    building = rebuild()
      .catch(error => { lastError = error && error.message ? error.message : String(error) })
      .finally(() => { building = null })
  }

  function snapshot(refresh) {
    ensureCacheLoaded()
    if (refresh === true) {
      // Explicit refresh: keep showing the cached result while incrementally
      // checking session revisions and reading only changed/live sessions.
      if (building === null) start()
      if (aggregate !== null) return resultPayload({ refreshing: true })
      return { ok: true, status: 'computing', progress: { ...progress }, refreshing: true }
    }
    if (aggregate !== null) return resultPayload({ refreshing: building !== null })
    if (building === null && lastError !== '') return { ok: false, status: 'error', error: lastError }
    if (building === null) start()
    return { ok: true, status: 'computing', progress: { ...progress } }
  }

  return { snapshot }
}

function isTrustedLocalRequest(headers) {
  const hostRaw = headers && (typeof headers.get === 'function' ? headers.get('host') : headers.host)
  const originRaw = headers && (typeof headers.get === 'function' ? headers.get('origin') : headers.origin)
  if (!hostRaw) return false
  if (originRaw === undefined || originRaw === null || originRaw === '') return true
  try {
    return new URL(originRaw).host === hostRaw
  } catch {
    return false
  }
}

function denyIfUntrusted(req, res, connection, peer) {
  let rejection
  try {
    if (connection !== null && connection !== undefined && typeof connection.requestRejection === 'function') {
      // DSH <= 0.2: the host connection service exposes requestRejection().
      rejection = connection.requestRejection(req)
    } else if (peer !== undefined && peer !== null) {
      // DSH >= 0.4: webServer admits/authenticates the route (auth defaults to
      // required) and passes the admitted Peer as the third handler argument.
      rejection = undefined
    } else if (connection !== null && connection !== undefined && typeof connection.admit === 'function') {
      // Direct handler call without the admitted peer: ask the 0.4 connection
      // service to verify the request itself.
      const admission = connection.admit({
        headers: req.headers,
        method: req.method,
        url: req.url,
        socket: req.socket ? { destroyed: req.socket.destroyed === true } : undefined,
      })
      rejection = admission && 'rejection' in admission ? admission.rejection : undefined
    } else if (connection === null || connection === undefined) {
      rejection = isTrustedLocalRequest(req.headers) ? undefined : 403
    } else {
      rejection = 403
    }
  } catch {
    rejection = 403
  }
  if (rejection !== undefined) {
    try {
      res.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
    } catch {
      // client gone
    }
    return true
  }
  return false
}

function sendJson(res, status, body) {
  try {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  } catch {
    // client gone
  }
}

function createStatsHandler(ctx, stats, routePath) {
  return async function handler(req, res, peer) {
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : null
    if (denyIfUntrusted(req, res, connection, peer)) return
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      const isStats = url.pathname === `${routePath}/stats` || url.pathname === `${routePath}/stats/`
      if (req.method === 'GET' && isStats) {
        const refresh = url.searchParams.get('refresh') === '1'
        sendJson(res, 200, stats.snapshot(refresh))
        return
      }
      sendJson(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error && error.message ? error.message : String(error) })
    }
  }
}

export async function apply(ctx, config) {
  await ctx.sessionProjections.register(turnCostProjection)
  const stats = createUsageStats(ctx, () => config)
  let routeRegistered = false
  function registerStatsRoute(webServer) {
    if (routeRegistered || !webServer || typeof webServer.register !== 'function') return
    routeRegistered = true
    const unregister = webServer.register({
      kind: 'prefix',
      path: STATS_ROUTE,
      handler: createStatsHandler(ctx, stats, STATS_ROUTE),
    })
    if (typeof unregister === 'function') {
      if (typeof ctx.effect === 'function') ctx.effect(() => unregister, 'cost-attendant: stats route')
      else ctx.on?.('dispose', unregister)
    }
  }
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], child => registerStatsRoute(child && child.webServer))
    }
  } catch {
    // ctx.inject is optional in tests
  }
  try {
    registerStatsRoute(typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
  } catch {
    // webServer may mount later
  }
}

export const __internals = {
  DEEPSEEK_PEAK_RULES,
  DEFAULT_MODELS,
  Config,
  turnCostProjection,
  normalizeUsage,
  lastStreamUsage,
  readCostConfig,
  isDeepseekFlashModel,
  LEGACY_PROVIDER_ALIASES,
  canonicalProvider,
  findPriceEntry,
  costOfSample,
  foldSessionUsage,
  aggregateUsageSamples,
  createUsageStats,
  createStatsHandler,
  STATS_ROUTE,
}
