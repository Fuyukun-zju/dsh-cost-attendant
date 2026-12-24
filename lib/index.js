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

export async function apply(ctx) {
  await ctx.sessionProjections.register(turnCostProjection)
}

export const __internals = {
  DEEPSEEK_PEAK_RULES,
  DEFAULT_MODELS,
  Config,
  turnCostProjection,
  normalizeUsage,
  lastStreamUsage,
}
