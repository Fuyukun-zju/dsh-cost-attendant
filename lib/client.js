/**
 * dsh-turn-cost-inline — Client half.
 *
 * Registered through the DSH client module loader as a lazy CJS factory. The
 * plugin contributes exactly one occupant to `conversation.chat.turnTail` and
 * never touches `conversation.composer.dock`.
 *
 * Data flow:
 *   Host session projection `turnCost` (folded from durable assistant/message
 *   usage events) -> `props.useProjection('turnCost')` -> per-turn cost line.
 *   If the projection is not available, the component falls back to the
 *   per-step `assistant-step` usage already present in the Turn snapshot.
 *
 * Prices live in the plugin Config (`turn-cost` namespace). The inline editor
 * saves the complete config with ONE atomic `form.mutate(ops)` call, so the
 * root-volatile Config keeps every field and never hits per-field revision
 * conflicts.
 */
window.__ModuleLoader__.load({
  id: 'dsh-cost-attendant',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var h = React.createElement

    var SETTINGS_NS = 'cost-attendant'
    var SETTINGS_SECTION_ID = 'cost-attendant-stats'
    var STATS_API = '/cost-attendant/api/stats'
    var PROJECTION_KEY = 'turnCost'
    var CSS_TAG_ID = 'dsh-cost-attendant/style'
    var EMPTY_ARRAY = []
    var EMPTY_OBJECT = {}
    var MAX_CHILD_SESSIONS = 64
    var MAX_CHILD_DEPTH = 5
    var CHILD_REFRESH = new Map()
    var SESSIONS = null

    var PRICE_KEYS = ['input', 'cacheRead', 'cacheWrite', 'output']
    var PRICE_LABELS = {
      input: '未缓存输入',
      cacheRead: '缓存命中',
      cacheWrite: '缓存写入',
      output: '输出',
    }

    var DEEPSEEK_PEAK_RULES = [
      { label: '高峰', days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', multiplier: 2 },
      { label: '高峰', days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00', multiplier: 2 },
    ]

    var PRICE_PRESETS = [
      {
        id: 'deepseek',
        label: 'DeepSeek Flash（官方价，默认）',
        entryLabel: 'DeepSeek Flash（官方价）',
        models: ['deepseek-flash', 'deepseek-v4.1-flash-1214'],
        input: 1,
        cacheRead: 0.02,
        output: 4,
        rules: DEEPSEEK_PEAK_RULES,
      },
      {
        id: 'deepseek-peak',
        label: 'DeepSeek Flash（高峰价）',
        entryLabel: 'DeepSeek Flash（高峰价）',
        models: ['deepseek-flash', 'deepseek-v4.1-flash-1214'],
        input: 2,
        cacheRead: 0.04,
        output: 8,
        rules: [],
      },
      {
        id: 'qwen4-max',
        label: 'Qwen4-Max',
        entryLabel: 'Qwen4-Max',
        models: ['qwen4-max'],
        input: 10,
        cacheRead: 0.5,
        output: 30,
        rules: [],
      },
      {
        id: 'kimi-k3.1-pro',
        label: 'Kimi K3.1 Pro',
        entryLabel: 'Kimi K3.1 Pro',
        models: ['kimi-k3.1-pro'],
        input: 13,
        cacheRead: 1.3,
        output: 68,
        rules: [],
      },
      {
        id: 'glm-5.4',
        label: 'GLM-5.4',
        entryLabel: 'GLM-5.4',
        models: ['glm-5.4'],
        input: 8,
        cacheRead: 2,
        output: 28,
        rules: [],
      },
      {
        id: 'minimax-m4',
        label: 'MiniMax-M4',
        entryLabel: 'MiniMax-M4',
        models: ['minimax/minimax-m4'],
        input: 5,
        cacheRead: 0.5,
        output: 20,
        rules: [],
      },
      {
        id: 'custom',
        label: '自定义',
        entryLabel: '',
        models: [],
        input: 0,
        cacheRead: 0,
        output: 0,
        rules: [],
      },
    ]

    var CSS = [
      '.dtci-row{display:flex;flex-direction:column;gap:6px;align-items:flex-start;margin:2px 0 0;max-width:100%;}',
      '.dtci-chip{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;font:inherit;font-size:12px;line-height:18px;cursor:pointer;user-select:none;padding:1px 8px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);}',
      '.dtci-chip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);}',
      '.dtci-chip[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);}',
      '.dtci-sign{font-weight:500;}',
      '.dtci-amount{font-variant-numeric:tabular-nums;font-weight:600;color:var(--dsw-alias-label-primary);}',
      '.dtci-badge{font-size:11px;line-height:16px;padding:0 5px;border-radius:var(--dsw-radius-xs);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-state-warn-tertiary);}',
      '.dtci-caret{opacity:.6;font-size:10px;}',
      '.dtci-panel{box-sizing:border-box;width:100%;max-width:560px;border-radius:var(--dsw-radius-lg);padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-panel);color-scheme:light;}',
      'body[data-ds-dark-theme] .dtci-panel{color-scheme:dark;}',
      '.dtci-panel-title{display:flex;justify-content:space-between;gap:10px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:6px;}',
      '.dtci-meta{display:flex;flex-direction:column;gap:2px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);margin-bottom:8px;}',
      '.dtci-table{width:100%;border-collapse:collapse;font-size:11.5px;color:var(--dsw-alias-label-secondary);}',
      '.dtci-table th{text-align:left;font-weight:500;padding:3px 0;color:var(--dsw-alias-label-tertiary);}',
      '.dtci-table td{padding:3px 0;border-top:1px solid var(--dsw-alias-border-l1);font-variant-numeric:tabular-nums;}',
      '.dtci-num{text-align:right;}',
      '.dtci-group-title{font-size:11px;line-height:17px;font-weight:600;color:var(--dsw-alias-label-secondary);margin:6px 0 2px;}',
      '.dtci-unknown{font-size:11.5px;line-height:18px;color:var(--dsw-alias-state-warn-primary);padding:4px 0;}',
      '.dtci-total{display:flex;justify-content:space-between;gap:10px;margin-top:8px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l2);font-size:12px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;}',
      '.dtci-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);margin-top:6px;}',
      '.dtci-editor{margin-top:10px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l2);}',
      '.dtci-editor-title{font-size:11.5px;line-height:17px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-bottom:6px;}',
      '.dtci-preset-row{display:flex;align-items:center;gap:8px;margin-bottom:6px;}',
      '.dtci-field-label{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.dtci-select{flex:1;min-width:0;color-scheme:inherit;}',
      '.dtci-select option{background-color:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.dtci-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;}',
      '.dtci-field{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.dtci-input{box-sizing:border-box;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;}',
      '.dtci-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}',
      '.dtci-actions{display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap;}',
      '.dtci-btn{box-sizing:border-box;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;}',
      '.dtci-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid);}',
      '.dtci-btn:disabled{opacity:.55;cursor:default;}',
      '.dtci-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:600;}',
      '.dtci-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);}',
      '.dtci-msg{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.dtci-children{margin-top:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2);}',
      '.dtci-child{padding:4px 0;border-top:1px solid var(--dsw-alias-border-l1);}',
      '.dtci-child:first-of-type{border-top:0;}',
      '.dtci-child-head{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-primary);}',
      '.dtci-child-label{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);}',
      '.dtci-child-amount{flex:none;font-variant-numeric:tabular-nums;font-weight:600;}',
      '.dtci-child-meta{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;margin-top:1px;}',
      '.dtci-section-title{font-size:11.5px;line-height:17px;font-weight:600;color:var(--dsw-alias-label-primary);margin:0 0 2px;}',
      '.dtci-subtotal,.dtci-child-subtotal{display:flex;justify-content:space-between;gap:10px;margin-top:4px;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}',
      '.dtci-stats{display:flex;flex-direction:column;gap:12px;padding:0 0 28px;max-width:980px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;color-scheme:light;}',
      'body[data-ds-dark-theme] .dtci-stats{color-scheme:dark;}',
      '.dtci-stats-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
      '.dtci-stats-title{font-size:16px;font-weight:600;margin:0;color:var(--dsw-alias-label-primary);}',
      '.dtci-stats-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:2px;max-width:680px;}',
      '.dtci-stats-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;}',
      '.dtci-card{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);padding:8px 10px;min-width:0;}',
      '.dtci-card-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}',
      '.dtci-card-value{font-size:16px;line-height:22px;font-weight:600;font-variant-numeric:tabular-nums;margin-top:2px;overflow-wrap:anywhere;}',
      '.dtci-card-sub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);margin-top:1px;}',
      '.dtci-stats-panel{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);overflow-x:auto;}',
      '.dtci-stats-scroll{overflow-x:auto;width:100%;}',
      '.dtci-stats-table{width:100%;border-collapse:collapse;font-size:12px;color:var(--dsw-alias-label-secondary);min-width:700px;}',
      '.dtci-stats-table.dtci-model-table{min-width:780px;}',
      '.dtci-stats-table th{text-align:left;font-weight:500;padding:7px 10px;color:var(--dsw-alias-label-tertiary);border-bottom:1px solid var(--dsw-alias-border-l2);white-space:nowrap;}',
      '.dtci-stats-table td{padding:8px 10px;border-top:1px solid var(--dsw-alias-border-l1);font-variant-numeric:tabular-nums;vertical-align:top;}',
      '.dtci-stats-table tr.dtci-provider-row{cursor:pointer;}',
      '.dtci-stats-table tr.dtci-provider-row:hover td{background:var(--dsw-alias-interactive-bg-hover);}',
      '.dtci-stats-table tr.dtci-provider-row td{padding-top:9px;padding-bottom:9px;}',
      '.dtci-stats-num{text-align:right;white-space:nowrap;}',
      '.dtci-provider-name{font-weight:600;color:var(--dsw-alias-label-primary);}',
      '.dtci-provider-id{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);}',
      '.dtci-model-name{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;}',
      '.dtci-price-tag{display:inline-block;font-size:10.5px;line-height:16px;padding:0 5px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
      '.dtci-price-tag-custom{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);}',
      '.dtci-price-tag-unknown{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);}',
      '.dtci-price-line{font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-tertiary);margin-top:2px;}',
      '.dtci-model-tr td{background:var(--dsw-alias-bg-base);}',
      '.dtci-editor-row td{background:var(--dsw-alias-bg-layer-2);padding:10px 12px;}',
      '.dtci-editor-inline{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);padding:10px 12px;background:var(--dsw-alias-bg-base);}',
      '.dtci-editor-inline .dtci-editor-title{margin-bottom:0;}',
      '.dtci-radio-row{display:flex;gap:14px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-primary);}',
      '.dtci-radio{display:inline-flex;align-items:center;gap:5px;cursor:pointer;}',
      '.dtci-radio input{margin:0;}',
      '.dtci-stats .dtci-input{height:30px;}',
      '.dtci-stats .dtci-grid{grid-template-columns:repeat(3,minmax(0,1fr));}',
      '.dtci-stats-toggle{display:inline-flex;align-items:center;gap:6px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;padding:0;}',
      '.dtci-stats-toggle:hover{color:var(--dsw-alias-label-primary);}',
      '.dtci-stats-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;}',
      '.dtci-stats-notice{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dtci-stats-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary);}',
      '.dtci-stats .dtci-btn{font-size:12px;}',
      '.dtci-btn-quiet{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:0 6px;}',
      '.dtci-btn-quiet:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}',
      '@media (max-width:720px){.dtci-stats-cards{grid-template-columns:repeat(2,minmax(0,1fr));}.dtci-stats-table{font-size:11px;}.dtci-stats-table th,.dtci-stats-table td{padding:6px 6px;}}',
      '@media (max-width:420px){.dtci-grid{grid-template-columns:1fr;}.dtci-preset-row{flex-wrap:wrap;}}',
    ].join('')

    /* ────────────────────────── 纯计算函数 ────────────────────────── */

    function num(value, fallback) {
      var n = typeof value === 'number' ? value : parseFloat(value)
      if (typeof n !== 'number' || !isFinite(n)) return fallback === undefined ? 0 : fallback
      return n
    }

    function str(value, fallback) {
      return typeof value === 'string' ? value : (fallback === undefined ? '' : fallback)
    }

    function bool(value, fallback) {
      return typeof value === 'boolean' ? value : fallback
    }

    function finiteCount(value) {
      return typeof value === 'number' && isFinite(value) && value >= 0
    }

    function countOrZero(value) {
      return finiteCount(value) ? value : 0
    }

    /** DeepSeek Flash family: every version (deepseek-flash, deepseek-v4.1-flash-*, deepseek-v4-flash-*, ...) shares official pricing. */
    function isDeepseekFlashModel(model) {
      return /^deepseek-(?:v[\d.]+-)?flash(?:$|-)/i.test(str(model, '').trim())
    }

    // Historical local proxy routes that were billed to the same account/key as
    // their upstream provider. `modlens-jiyuanlvdong` replays report
    // provider=jiyuanlvdong; `native-video` forwarded to tokenrhythm.studio
    // with JIYUANLVDONG_API_KEY.
    var LEGACY_PROVIDER_ALIASES = {
      'native-video': 'jiyuanlvdong',
      'modlens-jiyuanlvdong': 'jiyuanlvdong',
    }

    function canonicalProvider(provider) {
      var raw = str(provider, '').trim()
      if (raw === '') return raw
      var mapped = LEGACY_PROVIDER_ALIASES[raw.toLowerCase()]
      return typeof mapped === 'string' ? mapped : raw
    }

    function cloneRules(rules) {
      if (!Array.isArray(rules)) return []
      var out = []
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i]
        if (!rule || typeof rule !== 'object') continue
        out.push({
          label: str(rule.label, '高峰') || '高峰',
          days: Array.isArray(rule.days) ? rule.days.filter(function (day) { return isFinite(day) }) : [1, 2, 3, 4, 5],
          start: str(rule.start, '09:00') || '09:00',
          end: str(rule.end, '12:00') || '12:00',
          multiplier: num(rule.multiplier, 2),
        })
      }
      return out
    }

    function defaultModels() {
      return [
        {
          model: 'deepseek-flash',
          provider: '',
          label: 'DeepSeek Flash（官方价）',
          input: 1,
          cacheRead: 0.02,
          cacheWrite: 0,
          output: 4,
          rules: cloneRules(DEEPSEEK_PEAK_RULES),
        },
        {
          model: 'deepseek-v4.1-flash-1214',
          provider: '',
          label: 'DeepSeek V4.1 Flash（官方价）',
          input: 1,
          cacheRead: 0.02,
          cacheWrite: 0,
          output: 4,
          rules: cloneRules(DEEPSEEK_PEAK_RULES),
        },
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
    }

    function defaultConfig() {
      return {
        enabled: true,
        currency: '¥',
        perTokens: 1000000,
        decimals: 4,
        tzOffset: 8,
        models: defaultModels(),
      }
    }

    function sanitizeModel(raw) {
      if (!raw || typeof raw !== 'object') return null
      var model = str(raw.model, '').trim()
      if (model === '') return null
      return {
        model: model,
        provider: str(raw.provider, '').trim(),
        label: str(raw.label, ''),
        input: Math.max(0, num(raw.input, 0)),
        cacheRead: Math.max(0, num(raw.cacheRead, 0)),
        cacheWrite: Math.max(0, num(raw.cacheWrite, 0)),
        output: Math.max(0, num(raw.output, 0)),
        rules: cloneRules(raw.rules),
      }
    }

    function sanitizeConfig(raw) {
      if (!raw || typeof raw !== 'object') return defaultConfig()
      var perTokens = num(raw.perTokens, 1000000)
      if (!(perTokens > 0)) perTokens = 1000000
      var decimals = Math.round(num(raw.decimals, 4))
      if (decimals < 0) decimals = 0
      if (decimals > 8) decimals = 8
      var models = Array.isArray(raw.models)
        ? raw.models.map(sanitizeModel).filter(function (item) { return item !== null })
        : defaultModels()
      return {
        enabled: bool(raw.enabled, true),
        currency: str(raw.currency, '¥') || '¥',
        perTokens: perTokens,
        decimals: decimals,
        tzOffset: num(raw.tzOffset, 8),
        models: models,
      }
    }

    function findEntry(cfg, provider, model) {
      var models = cfg && Array.isArray(cfg.models) ? cfg.models : []
      var wantModel = str(model, '').trim().toLowerCase()
      var wantProvider = canonicalProvider(provider).toLowerCase()
      var official = null
      var exact = null
      var officialFamily = null
      var family = isDeepseekFlashModel(model)
      for (var i = 0; i < models.length; i++) {
        var entry = models[i]
        if (!entry) continue
        var entryModel = str(entry.model, '').trim().toLowerCase()
        var entryProvider = str(entry.provider, '').trim().toLowerCase()
        if (entryModel === wantModel) {
          if (entryProvider !== '' && wantProvider !== '' && entryProvider === wantProvider) {
            if (exact === null) exact = entry
          } else if (entryProvider === '' && official === null) {
            official = entry
          }
          continue
        }
        // Official price lookup falls back to the DeepSeek Flash family so
        // every version (1017, 1214, free, older 0731, future versions) uses
        // the same official price and peak/off-peak rules.
        if (family && entryProvider === '' && isDeepseekFlashModel(entry.model)) {
          if (entryModel === 'deepseek-flash') officialFamily = entry
          else if (officialFamily === null) officialFamily = entry
        }
      }
      return exact || official || officialFamily
    }

    /** Locate the official (provider-less) price entry for a model. */
    function findOfficialIndex(models, model) {
      var wantModel = str(model, '').trim().toLowerCase()
      if (wantModel === '') return -1
      for (var i = 0; i < models.length; i++) {
        var entry = models[i]
        if (!entry) continue
        if (str(entry.provider, '').trim() !== '') continue
        if (str(entry.model, '').trim().toLowerCase() === wantModel) return i
      }
      return -1
    }

    /** Locate a provider-specific override entry. */
    function findExactIndex(models, provider, model) {
      var wantModel = str(model, '').trim().toLowerCase()
      var wantProvider = canonicalProvider(provider).toLowerCase()
      if (wantModel === '' || wantProvider === '') return -1
      for (var i = 0; i < models.length; i++) {
        var entry = models[i]
        if (!entry) continue
        if (str(entry.model, '').trim().toLowerCase() !== wantModel) continue
        if (str(entry.provider, '').trim().toLowerCase() === wantProvider) return i
      }
      return -1
    }

    function findOfficialEntry(cfg, model) {
      var models = cfg && Array.isArray(cfg.models) ? cfg.models : []
      var index = findOfficialIndex(models, model)
      if (index >= 0) return models[index]
      // Family fallback for DeepSeek Flash versions without an exact entry.
      if (isDeepseekFlashModel(model)) {
        var first = null
        for (var i = 0; i < models.length; i++) {
          var entry = models[i]
          if (!entry || str(entry.provider, '').trim() !== '') continue
          if (!isDeepseekFlashModel(entry.model)) continue
          if (str(entry.model, '').trim().toLowerCase() === 'deepseek-flash') return entry
          if (first === null) first = entry
        }
        return first
      }
      return null
    }

    function findProviderOverride(cfg, provider, model) {
      var models = cfg && Array.isArray(cfg.models) ? cfg.models : []
      var index = findExactIndex(models, provider, model)
      return index >= 0 ? models[index] : null
    }

    /**
     * Index targeted by a save: provider-specific entries for a named provider,
     * the official wildcard entry only when no provider is given.
     */
    function findIndexForSave(models, provider, model) {
      if (str(provider, '').trim() !== '') return findExactIndex(models, provider, model)
      return findOfficialIndex(models, model)
    }

    /** Remove a provider-specific override; other entries stay untouched. */
    function removeProviderOverride(models, provider, model) {
      var wantModel = str(model, '').trim().toLowerCase()
      var wantProvider = canonicalProvider(provider).toLowerCase()
      var out = []
      for (var i = 0; i < (Array.isArray(models) ? models : []).length; i++) {
        var entry = models[i]
        if (!entry || typeof entry !== 'object') continue
        var isExact = wantProvider !== '' && wantModel !== ''
          && str(entry.provider, '').trim().toLowerCase() === wantProvider
          && str(entry.model, '').trim().toLowerCase() === wantModel
        if (!isExact) out.push(entry)
      }
      return out
    }

    /** Describe which pricing source applies to one provider + model. */
    function priceInfoFor(cfg, provider, model) {
      var override = findProviderOverride(cfg, provider, model)
      var official = findOfficialEntry(cfg, model)
      var effective = findEntry(cfg, provider, model)
      var mode = override !== null ? 'custom' : (official !== null ? 'official' : 'unknown')
      return { mode: mode, override: override, official: official, effective: effective }
    }

    function parseHM(text) {
      var match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim())
      if (!match) return null
      var hour = Number(match[1])
      var minute = Number(match[2])
      if (hour < 0 || hour > 24 || minute < 0 || minute > 59) return null
      return hour * 60 + minute
    }

    function wallClock(ms, tzOffset) {
      var offset = num(tzOffset, 8) * 3600000
      var date = new Date(ms + offset)
      function pad(n) { return n < 10 ? '0' + n : String(n) }
      var weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      var weekday = date.getUTCDay()
      return {
        ymd: date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate()),
        hm: pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()),
        weekday: weekday,
        weekdayName: weekdays[weekday],
        minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
      }
    }

    function ruleMatches(rule, ms, tzOffset) {
      if (!rule || typeof rule !== 'object') return false
      var wall = wallClock(ms, tzOffset)
      var days = Array.isArray(rule.days) ? rule.days : []
      if (days.length > 0 && days.indexOf(wall.weekday) < 0) return false
      var start = parseHM(rule.start)
      var end = parseHM(rule.end)
      if (start === null || end === null || start === end) return false
      if (end < start) return wall.minutes >= start || wall.minutes < end
      return wall.minutes >= start && wall.minutes < end
    }

    function resolveUnitPrices(entry, ms, cfg) {
      var base = {
        input: num(entry && entry.input, 0),
        cacheRead: num(entry && entry.cacheRead, 0),
        cacheWrite: num(entry && entry.cacheWrite, 0),
        output: num(entry && entry.output, 0),
      }
      var rules = entry && Array.isArray(entry.rules) ? entry.rules : []
      var matched = null
      for (var i = 0; i < rules.length; i++) {
        if (ruleMatches(rules[i], ms, cfg.tzOffset)) matched = rules[i]
      }
      if (matched !== null) {
        var multiplier = num(matched.multiplier, 1)
        if (!(multiplier > 0)) multiplier = 1
        return {
          unit: {
            input: base.input * multiplier,
            cacheRead: base.cacheRead * multiplier,
            cacheWrite: base.cacheWrite * multiplier,
            output: base.output * multiplier,
          },
          rule: {
            label: str(matched.label, '') || '峰谷',
            multiplier: multiplier,
            detail: str(matched.start, '') + '–' + str(matched.end, ''),
          },
        }
      }
      return { unit: base, rule: null }
    }

    function normalizeUsage(usage) {
      if (usage === null || typeof usage !== 'object') return null
      var fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
      var present = false
      for (var i = 0; i < fields.length; i++) {
        if (finiteCount(usage[fields[i]])) {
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

    function formatTokens(value) {
      var n = num(value, 0)
      try { return n.toLocaleString('en-US') } catch (err) { return String(n) }
    }

    function formatMoney(value, cfg) {
      var decimals = Math.max(0, Math.min(8, Math.round(num(cfg && cfg.decimals, 4))))
      var sign = value < 0 ? '-' : ''
      var abs = Math.abs(num(value, 0))
      var text = abs.toFixed(decimals)
      if (parseFloat(text) === 0 && abs > 0) {
        text = abs.toPrecision(3)
        if (text.indexOf('e') >= 0) text = abs.toExponential(2)
      }
      return sign + (cfg && cfg.currency ? cfg.currency : '¥') + text
    }

    function formatClock(ms, tzOffset) {
      if (!isFinite(ms)) return '未知'
      var wall = wallClock(ms, tzOffset)
      var offset = num(tzOffset, 8)
      return wall.ymd + ' ' + wall.hm + '（UTC' + (offset >= 0 ? '+' : '') + offset + '，' + wall.weekdayName + '）'
    }

    function routeLabel(provider, model) {
      var p = str(provider, '')
      var m = str(model, '')
      if (p !== '' && m !== '') return p + ' / ' + m
      if (m !== '') return m
      if (p !== '') return p
      return '未知'
    }

    function readTurnTail(turn) {
      try {
        if (!turn || !turn.data) return null
        var data = turn.data
        var value = typeof data.get === 'function' ? data.get('turn-tail') : data['turn-tail']
        if (!value || typeof value !== 'object') return null
        return value
      } catch (err) {
        return null
      }
    }

    function lastRouteOfTail(tail) {
      var usage = tail && tail.tokenUsage
      var routes = usage && Array.isArray(usage.routes) ? usage.routes : []
      for (var i = routes.length - 1; i >= 0; i--) {
        var route = routes[i]
        if (route && (str(route.provider, '') !== '' || str(route.model, '') !== '')) {
          return { provider: str(route.provider, ''), model: str(route.model, '') }
        }
      }
      return null
    }

    function fillRoutes(groups, fallbackRoute) {
      return groups.map(function (group) {
        var provider = str(group.provider, '')
        var model = str(group.model, '')
        if (provider === '' && model === '' && fallbackRoute !== null) {
          provider = fallbackRoute.provider
          model = fallbackRoute.model
        }
        return {
          provider: provider,
          model: model,
          input: num(group.input, 0),
          cacheRead: num(group.cacheRead, 0),
          cacheWrite: num(group.cacheWrite, 0),
          output: num(group.output, 0),
          samples: num(group.samples, 0),
          firstTime: num(group.firstTime, 0),
          lastTime: num(group.lastTime, 0),
        }
      })
    }

    function sumClientSteps(turn, fallbackRoute) {
      var sum = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, samples: 0 }
      var lastTime = 0
      var interrupted = false
      try {
        var steps = turn && Array.isArray(turn.steps) ? turn.steps : []
        for (var i = 0; i < steps.length; i++) {
          var step = steps[i]
          var data = step && step.data
          var value = data && typeof data.get === 'function' ? data.get('assistant-step') : null
          if (!value || typeof value !== 'object') continue
          if (value.status === 'interrupted' || (value.finalNode && value.finalNode.interrupted === true)) {
            interrupted = true
          }
          var usage = normalizeUsage(value.usage)
          if (usage === null) continue
          sum.input += usage.input
          sum.cacheRead += usage.cacheRead
          sum.cacheWrite += usage.cacheWrite
          sum.output += usage.output
          sum.samples += 1
          var time = value.finalNode && typeof value.finalNode.time === 'number'
            ? value.finalNode.time
            : (typeof value.time === 'number' ? value.time : 0)
          if (time > lastTime) lastTime = time
        }
      } catch (err) {
        // Malformed turn data must not crash the chat view.
      }
      if (sum.samples === 0) return { groups: [], lastTime: 0, interrupted: interrupted }
      return {
        groups: [{
          provider: fallbackRoute ? fallbackRoute.provider : '',
          model: fallbackRoute ? fallbackRoute.model : '',
          input: sum.input,
          cacheRead: sum.cacheRead,
          cacheWrite: sum.cacheWrite,
          output: sum.output,
          samples: sum.samples,
          firstTime: lastTime,
          lastTime: lastTime,
        }],
        lastTime: lastTime,
        interrupted: interrupted,
      }
    }

    function getTurnData(props, projection) {
      var turn = props && props.turn
      var turnNumber = turn && typeof turn.turn === 'number' ? turn.turn : null
      var tail = readTurnTail(turn)
      var fallbackRoute = lastRouteOfTail(tail)
      var projected = turnNumber !== null && projection && projection.turns
        ? projection.turns[String(turnNumber)]
        : null
      var projectedGroups = projected && Array.isArray(projected.groups) ? projected.groups : EMPTY_ARRAY
      var projectedChildren = projected && Array.isArray(projected.children) ? projected.children : EMPTY_ARRAY
      if (projected && (projectedGroups.length > 0 || projectedChildren.length > 0)) {
        return {
          groups: fillRoutes(projectedGroups, fallbackRoute),
          children: projectedChildren,
          endTime: typeof projected.endTime === 'number' ? projected.endTime : null,
          reason: str(projected.reason, ''),
          interrupted: projected.interrupted === true,
          source: 'host',
        }
      }
      var fallback = sumClientSteps(turn, fallbackRoute)
      if (fallback.groups.length > 0) {
        var endTime = projected && typeof projected.endTime === 'number'
          ? projected.endTime
          : (turn && turn.end && typeof turn.end.time === 'number' ? turn.end.time : fallback.lastTime)
        return {
          groups: fallback.groups,
          children: projectedChildren,
          endTime: endTime,
          reason: projected ? str(projected.reason, '') : '',
          interrupted: (projected && projected.interrupted === true) || fallback.interrupted,
          source: 'client',
        }
      }
      return null
    }

    function computeTurnCost(groups, cfg, ms) {
      var outGroups = []
      var total = 0
      var unknown = false
      var samples = 0
      var per = num(cfg && cfg.perTokens, 1000000)
      if (!(per > 0)) per = 1000000
      for (var i = 0; i < groups.length; i++) {
        var group = groups[i]
        var provider = str(group.provider, '')
        var model = str(group.model, '')
        samples += num(group.samples, 0)
        var entry = findEntry(cfg, provider, model)
        if (!entry) {
          unknown = true
          outGroups.push({
            provider: provider,
            model: model,
            entry: null,
            resolved: null,
            parts: [],
            total: 0,
            unknown: true,
            samples: num(group.samples, 0),
          })
          continue
        }
        var resolved = resolveUnitPrices(entry, ms, cfg)
        var tokensByKey = {
          input: num(group.input, 0),
          cacheRead: num(group.cacheRead, 0),
          cacheWrite: num(group.cacheWrite, 0),
          output: num(group.output, 0),
        }
        var parts = []
        var groupTotal = 0
        for (var j = 0; j < PRICE_KEYS.length; j++) {
          var key = PRICE_KEYS[j]
          var tokens = tokensByKey[key]
          var unitPrice = num(resolved.unit[key], 0)
          var amount = tokens / per * unitPrice
          groupTotal += amount
          parts.push({ key: key, label: PRICE_LABELS[key], tokens: tokens, unit: unitPrice, amount: amount })
        }
        total += groupTotal
        outGroups.push({
          provider: provider,
          model: model,
          entry: entry,
          resolved: resolved,
          parts: parts,
          total: groupTotal,
          unknown: false,
          samples: num(group.samples, 0),
        })
      }
      return { groups: outGroups, total: total, unknown: unknown, samples: samples }
    }

    function childLabel(entry) {
      var name = str(entry && entry.name, '').trim()
      if (name !== '') return name
      var label = str(entry && entry.label, '').trim()
      if (label !== '') return label
      return str(entry && entry.id, '')
    }

    function childProjectionEqual(left, right) {
      if (left === right) return true
      if (!left || !right) return false
      var leftKeys = Object.keys(left)
      var rightKeys = Object.keys(right)
      if (leftKeys.length !== rightKeys.length) return false
      for (var i = 0; i < leftKeys.length; i++) {
        var key = leftKeys[i]
        if (!Object.prototype.hasOwnProperty.call(right, key) || left[key] !== right[key]) return false
      }
      return true
    }

    /** Narrow the session-list projection table to this turn's subagent tree. */
    function selectChildProjections(state, children) {
      var result = {}
      if (!state || !state.projectionsBySession || !Array.isArray(children) || children.length === 0) return result
      var map = state.projectionsBySession
      var queue = []
      for (var i = 0; i < children.length; i++) {
        var child = children[i]
        if (!child || typeof child.id !== 'string' || child.id === '' || child.mode === 'external') continue
        queue.push({ id: child.id, depth: 1 })
      }
      var visited = {}
      var selected = 0
      while (queue.length > 0 && selected < MAX_CHILD_SESSIONS) {
        var item = queue.shift()
        if (!item || visited[item.id]) continue
        visited[item.id] = true
        var snapshot = map[item.id]
        if (snapshot) {
          result[item.id] = snapshot
          selected += 1
        }
        if (item.depth >= MAX_CHILD_DEPTH) continue
        var catalog = snapshot && snapshot.values ? snapshot.values.subagentCatalog : undefined
        if (Array.isArray(catalog)) {
          for (var j = 0; j < catalog.length; j++) {
            var nested = catalog[j]
            if (!nested || typeof nested.id !== 'string' || nested.id === '' || nested.mode === 'external') continue
            queue.push({ id: nested.id, depth: item.depth + 1 })
          }
        }
      }
      return result
    }

    /**
     * Read the child sessions recorded for one parent turn from the client
     * projection stores. Descendants come from each child's `subagentCatalog`
     * projection; usage comes from our `turnCost` projection on each child.
     */
    function collectChildUsages(children, projectionsBySession) {
      var result = { items: [], ids: [], pending: 0, truncated: false }
      if (!Array.isArray(children) || children.length === 0) return result
      var map = projectionsBySession && typeof projectionsBySession === 'object'
        ? projectionsBySession
        : EMPTY_OBJECT
      var queue = []
      for (var i = 0; i < children.length; i++) {
        var child = children[i]
        if (!child || typeof child.id !== 'string' || child.id === '' || child.mode === 'external') continue
        queue.push({ id: child.id, mode: child.mode || 'unknown', path: childLabel(child), depth: 1 })
      }
      var visited = {}
      while (queue.length > 0 && result.ids.length < MAX_CHILD_SESSIONS) {
        var item = queue.shift()
        if (!item || visited[item.id]) continue
        visited[item.id] = true
        result.ids.push(item.id)
        var snapshot = map[item.id]
        var values = snapshot && snapshot.values ? snapshot.values : null
        var turnCost = values ? values.turnCost : undefined
        if (turnCost && turnCost.turns) {
          result.items.push({ id: item.id, label: item.path, mode: item.mode, turnCost: turnCost })
        } else {
          result.pending += 1
        }
        if (item.depth >= MAX_CHILD_DEPTH) {
          result.truncated = true
          continue
        }
        var catalog = values ? values.subagentCatalog : undefined
        if (Array.isArray(catalog)) {
          for (var j = 0; j < catalog.length; j++) {
            var nested = catalog[j]
            if (!nested || typeof nested.id !== 'string' || nested.id === '' || nested.mode === 'external') continue
            queue.push({
              id: nested.id,
              mode: nested.mode || 'unknown',
              path: item.path + '/' + childLabel(nested),
              depth: item.depth + 1,
            })
          }
        }
      }
      if (queue.length > 0) result.truncated = true
      return result
    }

    function computeChildSummaries(items, cfg) {
      var sessions = []
      var total = 0
      var unknown = false
      var samples = 0
      for (var i = 0; i < items.length; i++) {
        var item = items[i]
        var turns = item.turnCost && item.turnCost.turns ? item.turnCost.turns : EMPTY_OBJECT
        var sessionTotal = 0
        var sessionUnknown = false
        var sessionSamples = 0
        var allGroups = []
        var routes = []
        var tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
        var turnKeys = Object.keys(turns)
        for (var k = 0; k < turnKeys.length; k++) {
          var turn = turns[turnKeys[k]] || EMPTY_OBJECT
          var rawGroups = Array.isArray(turn.groups) ? turn.groups : EMPTY_ARRAY
          var groupList = []
          for (var g = 0; g < rawGroups.length; g++) {
            var raw = rawGroups[g] || EMPTY_OBJECT
            groupList.push({
              provider: str(raw.provider, ''),
              model: str(raw.model, ''),
              input: num(raw.input, 0),
              cacheRead: num(raw.cacheRead, 0),
              cacheWrite: num(raw.cacheWrite, 0),
              output: num(raw.output, 0),
              samples: num(raw.samples, 0),
              firstTime: num(raw.firstTime, 0),
              lastTime: num(raw.lastTime, 0),
            })
          }
          var ms = typeof turn.endTime === 'number' && isFinite(turn.endTime) ? turn.endTime : 0
          if (!(ms > 0)) {
            for (var x = 0; x < groupList.length; x++) {
              if (groupList[x].lastTime > ms) ms = groupList[x].lastTime
            }
          }
          var turnResult = computeTurnCost(groupList, cfg, ms)
          sessionTotal += turnResult.total
          sessionUnknown = sessionUnknown || turnResult.unknown
          sessionSamples += turnResult.samples
          for (var r = 0; r < turnResult.groups.length; r++) {
            var group = turnResult.groups[r]
            allGroups.push(group)
            var route = routeLabel(group.provider, group.model)
            if (routes.indexOf(route) < 0) routes.push(route)
            for (var p = 0; p < group.parts.length; p++) {
              var part = group.parts[p]
              if (Object.prototype.hasOwnProperty.call(tokens, part.key)) {
                tokens[part.key] += num(part.tokens, 0)
              }
            }
          }
        }
        total += sessionTotal
        unknown = unknown || sessionUnknown
        samples += sessionSamples
        sessions.push({
          id: item.id,
          label: item.label,
          mode: item.mode,
          total: sessionTotal,
          unknown: sessionUnknown,
          groups: allGroups,
          routes: routes,
          tokens: tokens,
          samples: sessionSamples,
        })
      }
      return { sessions: sessions, total: total, unknown: unknown, samples: samples, count: sessions.length }
    }

    function requestChildRefresh(id) {
      if (!SESSIONS || typeof SESSIONS.refreshProjections !== 'function') return
      if (typeof id !== 'string' || id === '') return
      var now = Date.now()
      var record = CHILD_REFRESH.get(id)
      if (record && (!record.done || now - record.at < 30000)) return
      var next = { at: now, done: false }
      CHILD_REFRESH.set(id, next)
      try {
        Promise.resolve(SESSIONS.refreshProjections(id)).then(function () {
          next.done = true
        }, function () {
          next.done = true
        })
      } catch (err) {
        next.done = true
      }
    }

    function refreshChildProjections(ids) {
      if (!Array.isArray(ids)) return
      for (var i = 0; i < ids.length; i++) requestChildRefresh(ids[i])
    }

    function findPreset(id) {
      for (var i = 0; i < PRICE_PRESETS.length; i++) {
        if (PRICE_PRESETS[i].id === id) return PRICE_PRESETS[i]
      }
      return null
    }

    function presetForModel(model) {
      var want = str(model, '').trim().toLowerCase()
      if (want === '') return null
      for (var i = 0; i < PRICE_PRESETS.length; i++) {
        var preset = PRICE_PRESETS[i]
        if (preset.id === 'custom') continue
        if (preset.models.indexOf(want) >= 0) return preset.id
        if (isDeepseekFlashModel(model) && preset.models.indexOf('deepseek-flash') >= 0) return preset.id
      }
      return null
    }

    function rulesMatchPreset(rules, presetRules) {
      var left = Array.isArray(rules) ? rules : []
      var right = Array.isArray(presetRules) ? presetRules : []
      if (left.length !== right.length) return false
      for (var i = 0; i < left.length; i++) {
        var a = left[i] || {}
        var b = right[i] || {}
        if (Math.abs(num(a.multiplier, 1) - num(b.multiplier, 1)) > 1e-9) return false
        if (str(a.start, '') !== str(b.start, '')) return false
        if (str(a.end, '') !== str(b.end, '')) return false
        var aDays = Array.isArray(a.days) ? a.days.slice().sort(function (x, y) { return x - y }) : []
        var bDays = Array.isArray(b.days) ? b.days.slice().sort(function (x, y) { return x - y }) : []
        if (aDays.length !== bDays.length) return false
        for (var j = 0; j < aDays.length; j++) {
          if (aDays[j] !== bDays[j]) return false
        }
      }
      return true
    }

    function entryMatchesPreset(entry, preset) {
      if (!entry || !preset || preset.id === 'custom') return false
      return Math.abs(num(entry.input, 0) - preset.input) < 1e-9
        && Math.abs(num(entry.cacheRead, 0) - preset.cacheRead) < 1e-9
        && Math.abs(num(entry.output, 0) - preset.output) < 1e-9
        && rulesMatchPreset(entry.rules, preset.rules)
    }

    /** Pick the preset that exactly reproduces an existing entry for this model. */
    function presetForEntry(entry, model) {
      if (!entry) return null
      var wantModel = str(model, '').trim().toLowerCase()
      for (var i = 0; i < PRICE_PRESETS.length; i++) {
        var preset = PRICE_PRESETS[i]
        if (preset.id === 'custom') continue
        if (wantModel !== '' && preset.models.indexOf(wantModel) < 0) {
          if (!(isDeepseekFlashModel(model) && preset.models.indexOf('deepseek-flash') >= 0)) continue
        }
        if (entryMatchesPreset(entry, preset)) return preset.id
      }
      return null
    }

    function buildOps(config) {
      var value = sanitizeConfig(config)
      var keys = ['enabled', 'currency', 'perTokens', 'decimals', 'tzOffset', 'models']
      var ops = []
      for (var i = 0; i < keys.length; i++) {
        ops.push({ op: 'set', path: [keys[i]], value: value[keys[i]] })
      }
      return ops
    }

    /**
     * Apply one price edit to a copy of the model table.
     *
     * Official prices live in entries whose `provider` is empty and serve every
     * source by default. A named provider gets its own override entry; when the
     * submitted values and rules equal the model's official entry, any existing
     * override is removed so the source follows the official price again.
     * Provider-less edits keep updating the official entry directly.
     */
    function buildModelsForSave(cfg, provider, model, prices, activePreset) {
      var models = (Array.isArray(cfg.models) ? cfg.models : []).map(sanitizeModel).filter(function (entry) {
        return entry !== null
      })
      var wantProvider = canonicalProvider(provider).trim()
      var officialIndex = findOfficialIndex(models, model)
      var exactIndex = wantProvider !== '' ? findExactIndex(models, wantProvider, model) : -1
      var targetIndex = wantProvider !== '' ? exactIndex : officialIndex
      var existing = targetIndex >= 0 ? models[targetIndex] : null
      var official = findOfficialEntry({ models: models }, model)
      var rules
      if (activePreset === 'deepseek') {
        rules = cloneRules(DEEPSEEK_PEAK_RULES)
      } else if (activePreset === 'custom') {
        if (existing !== null) rules = cloneRules(existing.rules)
        else if (official !== null) rules = cloneRules(official.rules)
        else rules = []
      } else {
        rules = []
      }
      var cacheWrite = existing !== null
        ? num(existing.cacheWrite, 0)
        : (official !== null ? num(official.cacheWrite, 0) : 0)

      if (wantProvider !== '') {
        var followsOfficial = official !== null
          && Math.abs(num(prices.input, 0) - num(official.input, 0)) < 1e-9
          && Math.abs(num(prices.cacheRead, 0) - num(official.cacheRead, 0)) < 1e-9
          && Math.abs(num(prices.output, 0) - num(official.output, 0)) < 1e-9
          && Math.abs(cacheWrite - num(official.cacheWrite, 0)) < 1e-9
          && rulesMatchPreset(rules, official.rules)
        if (followsOfficial) {
          if (exactIndex >= 0) models.splice(exactIndex, 1)
          return models
        }
        if (exactIndex >= 0) {
          models[exactIndex] = {
            model: models[exactIndex].model,
            provider: models[exactIndex].provider,
            label: models[exactIndex].label,
            input: prices.input,
            cacheRead: prices.cacheRead,
            cacheWrite: cacheWrite,
            output: prices.output,
            rules: rules,
          }
        } else {
          var providerPreset = findPreset(activePreset)
          models.push({
            model: model,
            provider: wantProvider,
            label: providerPreset && activePreset !== 'custom' ? providerPreset.entryLabel : '',
            input: prices.input,
            cacheRead: prices.cacheRead,
            cacheWrite: cacheWrite,
            output: prices.output,
            rules: rules,
          })
        }
        return models
      }

      if (officialIndex >= 0) {
        models[officialIndex] = {
          model: models[officialIndex].model,
          provider: '',
          label: models[officialIndex].label,
          input: prices.input,
          cacheRead: prices.cacheRead,
          cacheWrite: cacheWrite,
          output: prices.output,
          rules: rules,
        }
      } else {
        var officialPreset = findPreset(activePreset)
        models.push({
          model: model,
          provider: '',
          label: officialPreset && activePreset !== 'custom' ? officialPreset.entryLabel : '',
          input: prices.input,
          cacheRead: prices.cacheRead,
          cacheWrite: cacheWrite,
          output: prices.output,
          rules: rules,
        })
      }
      return models
    }

    /* ────────────────────────── 配置存储 ────────────────────────── */

    function createStore(initialForm) {
      var form = null
      var listeners = []
      var cached = null
      var hostReady = false
      var lastError = ''
      var offForm = null

      function currentValue() {
        if (hostReady && form) {
          var snap = form.getSnapshot()
          if (snap && snap.status === 'ready') return snap.value
        }
        return defaultConfig()
      }

      function build() {
        var source = 'local'
        var status = 'local'
        var writable = true
        var message = ''
        if (form) {
          var snap = form.getSnapshot()
          if (snap && snap.status === 'ready') {
            source = 'host'
            writable = !!snap.writable
            status = writable ? 'ready' : 'readonly'
            if (!writable) message = '当前为只读，使用服务端价格表'
          } else if (snap && snap.status === 'unavailable') {
            status = 'unavailable'
            message = '服务端设置不可用'
          } else {
            status = 'loading'
            message = '正在连接设置服务…'
          }
        }
        if (lastError) message = lastError
        return {
          source: source,
          status: status,
          writable: writable,
          message: message,
          value: sanitizeConfig(currentValue()),
        }
      }

      function emit() {
        cached = build()
        var list = listeners.slice()
        for (var i = 0; i < list.length; i++) {
          try { list[i]() } catch (err) { /* one subscriber must not break others */ }
        }
      }

      function refreshHost() {
        if (!form) return
        var snap = form.getSnapshot()
        hostReady = !!(snap && snap.status === 'ready')
        emit()
      }

      function onFormChange() {
        refreshHost()
      }

      function attachForm(next) {
        if (!next || next === form) return
        if (offForm) {
          try { offForm() } catch (err) { /* ignore */ }
          offForm = null
        }
        form = next
        try { offForm = form.subscribe(onFormChange) } catch (err) { offForm = null }
        onFormChange()
      }

      if (initialForm) attachForm(initialForm)
      cached = build()

      return {
        getSnapshot: function () {
          if (cached === null) cached = build()
          return cached
        },
        attachForm: attachForm,
        subscribe: function (listener) {
          listeners.push(listener)
          return function () {
            var index = listeners.indexOf(listener)
            if (index >= 0) listeners.splice(index, 1)
          }
        },
        save: function (next) {
          var value = sanitizeConfig(next)
          lastError = ''
          if (!form) {
            lastError = '设置服务不可用，无法保存到 profile'
            emit()
            return Promise.resolve(false)
          }
          var snap = form.getSnapshot()
          if (!snap || snap.status !== 'ready') {
            lastError = '设置服务尚未就绪，无法保存'
            emit()
            return Promise.resolve(false)
          }
          if (!snap.writable) {
            lastError = '服务端价格表当前为只读，未保存更改'
            emit()
            return Promise.resolve(false)
          }
          var ops = buildOps(value)
          function finish(ok, message) {
            if (ok) {
              lastError = ''
              emit()
              return true
            }
            lastError = message || '保存失败：服务端拒绝了本次保存'
            emit()
            return false
          }
          try {
            return Promise.resolve(form.mutate(ops)).then(function (ok) {
              return finish(ok === true)
            }, function (err) {
              return finish(false, '保存失败：' + (err && err.message ? err.message : String(err)))
            })
          } catch (err) {
            return Promise.resolve(finish(false, '保存失败：' + (err && err.message ? err.message : String(err))))
          }
        },
        dispose: function () {
          if (offForm) {
            try { offForm() } catch (err) { /* ignore */ }
            offForm = null
          }
        },
      }
    }

    var EMPTY_SNAPSHOT = {
      source: 'local',
      status: 'unavailable',
      writable: false,
      message: '价格表存储不可用',
      value: null,
    }
    var NO_STORE = {
      getSnapshot: function () { return EMPTY_SNAPSHOT },
      subscribe: function () { return function () {} },
    }
    var STORE = null

    function useSnapshot(store) {
      var target = store || NO_STORE
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(
          React.useCallback(function (callback) { return target.subscribe(callback) }, [target]),
          React.useCallback(function () { return target.getSnapshot() }, [target]),
          React.useCallback(function () { return target.getSnapshot() }, [target]),
        )
      }
      var pair = React.useState(function () { return target.getSnapshot() })
      React.useEffect(function () {
        return target.subscribe(function () { pair[1](target.getSnapshot()) })
      }, [target])
      return pair[0]
    }

    /* ────────────────────────── 视图 ────────────────────────── */

    function renderGroupTable(group, cfg) {
      var rows = group.parts.map(function (part) {
        return h('tr', { key: part.key },
          h('td', null, part.label),
          h('td', { className: 'dtci-num' }, formatTokens(part.tokens)),
          h('td', { className: 'dtci-num' }, formatMoney(part.unit, cfg)),
          h('td', { className: 'dtci-num' }, formatMoney(part.amount, cfg))
        )
      })
      return h('table', { className: 'dtci-table' },
        h('thead', null, h('tr', null,
          h('th', null, '类别'),
          h('th', { className: 'dtci-num' }, 'tokens'),
          h('th', { className: 'dtci-num' }, '单价'),
          h('th', { className: 'dtci-num' }, '金额')
        )),
        h('tbody', null, rows)
      )
    }

    function CostTail(props) {
      var openPair = React.useState(false)
      var open = openPair[0]
      var setOpen = openPair[1]
      var presetPair = React.useState(null)
      var preset = presetPair[0]
      var setPreset = presetPair[1]
      var draftPair = React.useState(null)
      var draftState = draftPair[0]
      var setDraft = draftPair[1]
      var msgPair = React.useState('')
      var saveMsg = msgPair[0]
      var setSaveMsg = msgPair[1]
      var savingPair = React.useState(false)
      var saving = savingPair[0]
      var setSaving = savingPair[1]

      var store = STORE || NO_STORE
      var snap = useSnapshot(store)
      var cfg = snap.value || defaultConfig()
      var projection = props.useProjection(PROJECTION_KEY)
      var turnData = getTurnData(props, projection)
      var children = turnData ? turnData.children : EMPTY_ARRAY
      var useSessions = typeof props.useSessions === 'function'
        ? props.useSessions
        : function (selector) { return selector({ projectionsBySession: EMPTY_OBJECT }) }
      var projectionsBySession = useSessions(function (state) {
        return selectChildProjections(state, children)
      }, childProjectionEqual)
      var childData = collectChildUsages(children, projectionsBySession)
      var childIdsKey = childData.ids.join('|')
      React.useEffect(function () {
        if (SESSIONS && childIdsKey !== '') refreshChildProjections(childData.ids)
        return undefined
      }, [childIdsKey])
      if (!turnData || !cfg.enabled) return null

      var endTime = typeof turnData.endTime === 'number' && isFinite(turnData.endTime)
        ? turnData.endTime
        : 0
      if (!(endTime > 0)) {
        var maxTime = 0
        for (var ti = 0; ti < turnData.groups.length; ti++) {
          if (turnData.groups[ti].lastTime > maxTime) maxTime = turnData.groups[ti].lastTime
        }
        endTime = maxTime
      }
      var result = computeTurnCost(turnData.groups, cfg, endTime)
      var childResult = computeChildSummaries(childData.items, cfg)
      var hasChildren = children.length > 0 || childData.ids.length > 0
      var childPending = childData.pending > 0
      var childUnknown = childResult.unknown
      var primaryGroup = result.groups.length > 0 ? result.groups[result.groups.length - 1] : null
      var routeProvider = primaryGroup ? primaryGroup.provider : ''
      var routeModel = primaryGroup ? primaryGroup.model : ''
      var unknown = result.unknown
      var totalAmount = (unknown ? 0 : result.total) + childResult.total
      var totalText = unknown ? '未配置单价' : formatMoney(totalAmount, cfg)

      var routeList = []
      for (var ri = 0; ri < result.groups.length; ri++) {
        var label = routeLabel(result.groups[ri].provider, result.groups[ri].model)
        if (routeList.indexOf(label) < 0) routeList.push(label)
      }
      var modelText = routeList.length > 0 ? routeList.join('、') : '未知'
      if (result.groups.length > 1) modelText += '（本轮经过 ' + result.groups.length + ' 个路由）'

      var badges = []
      for (var bi = 0; bi < result.groups.length; bi++) {
        var resolved = result.groups[bi].resolved
        if (resolved && resolved.rule) {
          badges.push(h('span', { key: 'peak', className: 'dtci-badge' }, resolved.rule.label + (resolved.rule.multiplier === 1 ? '' : '×' + resolved.rule.multiplier)))
          break
        }
      }
      if (hasChildren) {
        badges.push(h('span', { key: 'child', className: 'dtci-badge' },
          '含子智能体' + (childResult.count > 0 ? ' ' + childResult.count : '') + (childPending ? '…' : '')))
      }
      if (childUnknown) {
        badges.push(h('span', { key: 'child-unknown', className: 'dtci-badge' }, '子智能体部分未计价'))
      }

      var chip = h('button', {
        key: 'chip',
        type: 'button',
        className: 'dtci-chip',
        'aria-expanded': open,
        title: open
          ? '本轮花费（点击收起明细）'
          : (unknown ? '本轮花费（未配置单价，点击填写）' : '本轮花费（点击查看明细）'),
        onClick: function () { setOpen(!open) },
      },
        h('span', { className: 'dtci-sign' }, '本轮花费'),
        h('span', { className: 'dtci-amount' }, totalText),
        badges,
        h('span', { className: 'dtci-caret' }, open ? '▲' : '▼')
      )

      if (!open) return h('div', { className: 'dtci-row', 'data-turn-cost': props.seq }, chip)

      var baseEntry = primaryGroup ? primaryGroup.entry : null
      var matchedPreset = presetForEntry(baseEntry, routeModel)
      var modelPreset = presetForModel(routeModel)
      var activePreset = preset !== null
        ? preset
        : (matchedPreset !== null
          ? matchedPreset
          : (baseEntry ? 'custom' : (modelPreset !== null ? modelPreset : 'deepseek')))
      var activePresetDef = findPreset(activePreset) || PRICE_PRESETS[0]
      var draft = draftState !== null ? draftState : {
        input: String(baseEntry ? baseEntry.input : activePresetDef.input),
        cacheRead: String(baseEntry ? baseEntry.cacheRead : activePresetDef.cacheRead),
        output: String(baseEntry ? baseEntry.output : activePresetDef.output),
      }

      function applyPreset(id) {
        setPreset(id)
        setSaveMsg('')
        if (id !== 'custom') {
          var nextPreset = findPreset(id)
          if (nextPreset) {
            setDraft({
              input: String(nextPreset.input),
              cacheRead: String(nextPreset.cacheRead),
              output: String(nextPreset.output),
            })
          }
        } else if (draftState === null) {
          setDraft({
            input: draft.input,
            cacheRead: draft.cacheRead,
            output: draft.output,
          })
        }
      }

      function changeDraft(key, value) {
        var next = {
          input: draft.input,
          cacheRead: draft.cacheRead,
          output: draft.output,
        }
        next[key] = value
        if (activePreset !== 'custom') setPreset('custom')
        setSaveMsg('')
        setDraft(next)
      }

      function saveDraft() {
        var keys = ['input', 'cacheRead', 'output']
        var prices = {}
        for (var pi = 0; pi < keys.length; pi++) {
          var raw = String(draft[keys[pi]]).trim()
          var value = raw === '' ? NaN : Number(raw)
          if (!isFinite(value) || value < 0) {
            setSaveMsg('单价需为不小于 0 的数字')
            return
          }
          prices[keys[pi]] = value
        }
        if (routeModel === '') {
          setSaveMsg('无法确定本轮的模型，无法保存')
          return
        }
        var models = buildModelsForSave(cfg, routeProvider, routeModel, prices, activePreset)
        var next = {
          enabled: cfg.enabled,
          currency: cfg.currency,
          perTokens: cfg.perTokens,
          decimals: cfg.decimals,
          tzOffset: cfg.tzOffset,
          models: models,
        }
        setSaving(true)
        setSaveMsg('保存中…')
        store.save(next).then(function (ok) {
          setSaving(false)
          if (ok) {
            setDraft(null)
            setPreset(null)
            setSaveMsg('已保存，已按新单价重算')
          } else {
            setSaveMsg('保存失败：' + (store.getSnapshot().message || '未知原因'))
          }
        }, function (err) {
          setSaving(false)
          setSaveMsg('保存失败：' + (err && err.message ? err.message : String(err)))
        })
      }

      var meta = []
      meta.push(h('div', { key: 'model' }, (hasChildren ? '主会话模型：' : '模型：') + modelText))
      var aliasNotes = []
      for (var ai = 0; ai < result.groups.length; ai++) {
        var aliasFrom = result.groups[ai].provider
        var aliasTo = canonicalProvider(aliasFrom)
        if (aliasFrom !== '' && aliasTo !== aliasFrom) {
          var note = aliasFrom + ' → ' + aliasTo
          if (aliasNotes.indexOf(note) < 0) aliasNotes.push(note)
        }
      }
      if (aliasNotes.length > 0) {
        meta.push(h('div', { key: 'alias' }, '来源归并：' + aliasNotes.join('、') + '（按同一账户/上游计费）'))
      }
      meta.push(h('div', { key: 'time' }, '计费时刻：' + formatClock(endTime, cfg.tzOffset)))
      meta.push(h('div', { key: 'src' },
        (turnData.source === 'host'
          ? 'token 来源：会话事件投影，按每步 assistant-step 的 usage 容错累加'
          : 'token 来源：本页会话数据，按每步 assistant-step 的 usage 容错累加')
        + '（' + result.samples + ' 个样本）'
        + '；缺 cacheRead/cacheWrite 记 0，缺 totalTokens 不影响'
        + (hasChildren
          ? '；子智能体：按各子会话投影单独读取并计入'
            + (childPending ? '（仍有子智能体加载中）' : '')
            + (childData.truncated ? '（子会话数量达到上限，已截断）' : '')
          : '')
        + (turnData.interrupted ? '；该回合曾被中断，显示已产生的用量' : '')
        + (turnData.reason && turnData.reason !== 'completed' ? '；回合结束原因：' + turnData.reason : '')))
      var priceLine
      if (unknown) {
        priceLine = '未配置（在下方填入单价后保存）'
      } else if (primaryGroup && primaryGroup.resolved && primaryGroup.resolved.rule) {
        var rule = primaryGroup.resolved.rule
        priceLine = rule.label + ' ×' + rule.multiplier + '（' + rule.detail + '）'
      } else {
        priceLine = '基础价（' + ((primaryGroup && primaryGroup.entry && (primaryGroup.entry.label || primaryGroup.entry.model)) || '') + '）'
      }
      meta.push(h('div', { key: 'rule' }, '生效价格：' + priceLine))
      meta.push(h('div', { key: 'unit' }, '单价口径：' + (cfg.currency || '¥') + ' / 每 ' + formatTokens(cfg.perTokens) + ' tokens'))

      var tables = result.groups.map(function (group, index) {
        var key = 'group-' + index
        if (group.unknown) {
          return h('div', { key: key },
            result.groups.length > 1
              ? h('div', { className: 'dtci-group-title' }, routeLabel(group.provider, group.model))
              : null,
            h('div', { className: 'dtci-unknown' }, '该模型未配置单价'))
        }
        return h('div', { key: key },
          result.groups.length > 1
            ? h('div', { className: 'dtci-group-title' }, routeLabel(group.provider, group.model))
            : null,
          renderGroupTable(group, cfg))
      })

      var mainSubtotal = hasChildren
        ? h('div', { className: 'dtci-subtotal' },
            h('span', null, '主会话小计'),
            h('span', null, unknown ? '未配置单价' : formatMoney(result.total, cfg)))
        : null

      var childRows = childResult.sessions.map(function (session) {
        var routeText = session.routes.length > 0 ? session.routes.join('、') : '未知模型'
        var tokensText = '输入 ' + formatTokens(session.tokens.input)
          + ' / 缓存命中 ' + formatTokens(session.tokens.cacheRead)
          + ' / 缓存写入 ' + formatTokens(session.tokens.cacheWrite)
          + ' / 输出 ' + formatTokens(session.tokens.output)
        var depth = session.label ? session.label.split('/').length - 1 : 0
        return h('div', {
          className: 'dtci-child',
          key: session.id,
          style: depth > 0 ? { paddingLeft: (depth * 12) + 'px' } : undefined,
        },
          h('div', { className: 'dtci-child-head' },
            h('span', { className: 'dtci-child-label' }, session.label || session.id),
            h('span', { className: 'dtci-child-amount' }, session.unknown ? '未配置单价' : formatMoney(session.total, cfg))),
          h('div', { className: 'dtci-child-meta' }, routeText + ' · ' + tokensText))
      })
      var childSection = null
      if (hasChildren) {
        childSection = h('div', { className: 'dtci-children' },
          h('div', { className: 'dtci-group-title' },
            '子智能体' + (childPending ? '（加载中…）' : '') + (childData.truncated ? '（已截断）' : '')),
          childRows.length > 0
            ? childRows
            : h('div', { className: 'dtci-hint' }, childPending ? '正在读取子智能体会话的用量…' : '子智能体暂无可用用量'),
          childRows.length > 0
            ? h('div', { className: 'dtci-child-subtotal' },
                h('span', null, '子智能体小计'),
                h('span', null, childUnknown ? '部分未计价 ' + formatMoney(childResult.total, cfg) : formatMoney(childResult.total, cfg)))
            : null)
      }

      var editor = h('div', { className: 'dtci-editor' },
        h('div', { className: 'dtci-editor-title' },
          '调整单价（' + (cfg.currency || '¥') + ' / 每 ' + formatTokens(cfg.perTokens) + ' tokens）'),
        h('label', { className: 'dtci-preset-row' },
          h('span', { className: 'dtci-field-label' }, '价格预设'),
          h('select', {
            className: 'dtci-input dtci-select',
            value: activePreset,
            onChange: function (event) { applyPreset(event.target.value) },
          }, PRICE_PRESETS.map(function (item) {
            return h('option', { key: item.id, value: item.id }, item.label)
          }))),
        h('div', { className: 'dtci-grid' },
          h('label', { className: 'dtci-field' },
            h('span', null, '输入价格'),
            h('input', {
              className: 'dtci-input',
              type: 'number', step: 'any', min: '0',
              value: draft.input,
              onChange: function (event) { changeDraft('input', event.target.value) },
            })),
          h('label', { className: 'dtci-field' },
            h('span', null, '缓存命中'),
            h('input', {
              className: 'dtci-input',
              type: 'number', step: 'any', min: '0',
              value: draft.cacheRead,
              onChange: function (event) { changeDraft('cacheRead', event.target.value) },
            })),
          h('label', { className: 'dtci-field' },
            h('span', null, '输出价格'),
            h('input', {
              className: 'dtci-input',
              type: 'number', step: 'any', min: '0',
              value: draft.output,
              onChange: function (event) { changeDraft('output', event.target.value) },
            }))),
        h('div', { className: 'dtci-actions' },
          h('button', {
            type: 'button',
            className: 'dtci-btn dtci-btn-primary',
            disabled: saving,
            onClick: saveDraft,
          }, saving ? '保存中…' : '保存并重算'),
          saveMsg ? h('span', { className: 'dtci-msg' }, saveMsg) : null),
        h('div', { className: 'dtci-hint' },
          unknown
            ? '这个模型还没有价格。选好预设（默认 DeepSeek 官方价）或自定义填价后保存，会新增一条只对当前来源生效的单价。'
            : '改的是「' + (canonicalProvider(routeProvider) !== routeProvider && routeProvider !== ''
                ? routeProvider + '（实际计为 ' + canonicalProvider(routeProvider) + '）'
                : (routeProvider || '任意来源')) + '」下模型 ' + routeModel + ' 的自定义单价，官方默认价和其他来源不受影响；若填入的价格与官方默认价一致，保存后会恢复跟随官方价。保存后当前回合与所有历史回合立即按新价重算。'
              + (hasChildren ? ' 子智能体按同一份价格表计价。' : '')))

      var panel = h('div', { key: 'panel', className: 'dtci-panel', role: 'region', 'aria-label': '本轮花费明细' },
        h('div', { className: 'dtci-panel-title' },
          h('span', null, '本轮花费明细'),
          h('span', { className: 'dtci-amount' }, totalText)),
        h('div', { className: 'dtci-meta' }, meta),
        hasChildren ? h('div', { className: 'dtci-section-title' }, '主会话') : null,
        tables,
        mainSubtotal,
        childSection,
        h('div', { className: 'dtci-total' },
          h('span', null, '合计'),
          h('span', null, unknown
            ? '未配置单价'
            : formatMoney(totalAmount, cfg) + (childUnknown ? '（子智能体部分未计价）' : ''))),
        editor,
        h('div', { className: 'dtci-hint' },
          '金额按当前价格表实时计算；修改单价后，所有回合的金额会立即更新。'))

      return h('div', { className: 'dtci-row', 'data-turn-cost': props.seq }, panel, chip)
    }

    /* ────────────────────────── 按来源统计（设置页） ────────────────────────── */

    function statsFetch(refresh) {
      if (typeof fetch !== 'function') return Promise.reject(new Error('当前环境不支持本地统计请求'))
      var url = STATS_API + (refresh ? '?refresh=1' : '')
      return fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      }).then(function (res) {
        return res.json().catch(function () { return null }).then(function (body) {
          if (!res.ok) throw new Error(body && body.error ? body.error : ('HTTP ' + res.status))
          if (!body || body.ok === false || body.status === 'error') {
            throw new Error(body && body.error ? body.error : '统计服务返回错误')
          }
          return body
        })
      })
    }

    function unitText(value) {
      var n = num(value, 0)
      if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n))
      return String(parseFloat(n.toFixed(6)))
    }

    function describeEntryPrice(entry) {
      if (!entry) return '未配置单价'
      var text = '输入 ' + unitText(entry.input)
        + ' · 缓存命中 ' + unitText(entry.cacheRead)
        + ' · 输出 ' + unitText(entry.output)
      var rules = Array.isArray(entry.rules) ? entry.rules : []
      if (rules.length > 0) {
        var multiplier = num(rules[0].multiplier, 1)
        var label = str(rules[0].label, '') || '高峰'
        text += ' · ' + label + '×' + unitText(multiplier)
      }
      return text
    }

    function statsDate(ms, tzOffset) {
      if (!isFinite(ms) || ms <= 0) return '—'
      var wall = wallClock(ms, tzOffset)
      return wall.ymd + ' ' + wall.hm
    }

    function statsProviderName(data, provider) {
      var labels = data && data.providerLabels && typeof data.providerLabels === 'object' ? data.providerLabels : EMPTY_OBJECT
      var key = str(provider, '')
      if (key === '') return labels[''] || '未标注来源'
      if (typeof labels[key] === 'string' && labels[key] !== '') return labels[key]
      return key
    }

    function tokenTotal(obj) {
      return num(obj && obj.input, 0) + num(obj && obj.cacheRead, 0)
        + num(obj && obj.cacheWrite, 0) + num(obj && obj.output, 0)
    }

    function CostStatsPage(props) {
      var store = STORE || NO_STORE
      var snap = useSnapshot(store)
      var cfg = snap.value || defaultConfig()
      var writable = snap.writable === true || snap.source === 'local'

      var requestPair = React.useState({ key: 0, refresh: false })
      var request = requestPair[0]
      var setRequest = requestPair[1]
      var loadPair = React.useState({ status: 'loading', data: null, error: '', progress: null, refreshing: false })
      var load = loadPair[0]
      var setLoad = loadPair[1]
      var expandedPair = React.useState(EMPTY_OBJECT)
      var expanded = expandedPair[0]
      var setExpanded = expandedPair[1]
      var editingPair = React.useState(null)
      var editing = editingPair[0]
      var setEditing = editingPair[1]
      var editorPair = React.useState(null)
      var editor = editorPair[0]
      var setEditor = editorPair[1]
      var msgPair = React.useState('')
      var pageMsg = msgPair[0]
      var setPageMsg = msgPair[1]
      var savingPair = React.useState(false)
      var saving = savingPair[0]
      var setSaving = savingPair[1]

      React.useEffect(function () {
        var cancelled = false
        var timer = null
        var refreshRequested = request.refresh === true
        function schedule(fn, ms) {
          timer = setTimeout(function () {
            timer = null
            if (!cancelled) fn()
          }, ms)
          if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
        }
        function step(refresh) {
          if (cancelled) return
          statsFetch(refresh).then(function (payload) {
            if (cancelled) return
            if (payload.status === 'computing') {
              setLoad(function (prev) {
                return {
                  status: 'computing',
                  data: prev.data || null,
                  error: '',
                  progress: payload.progress || null,
                  refreshing: true,
                }
              })
              schedule(function () { step(false) }, 650)
              return
            }
            var refreshing = payload.refreshing === true
            setLoad({ status: 'ready', data: payload, error: '', progress: null, refreshing: refreshing })
            if (refreshing) schedule(function () { step(false) }, 1200)
          }, function (err) {
            if (cancelled) return
            setLoad(function (prev) {
              return {
                status: 'error',
                data: prev.data || null,
                error: err && err.message ? err.message : String(err),
                progress: null,
                refreshing: false,
              }
            })
          })
        }
        step(refreshRequested)
        return function () {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [request.key])

      function reloadStats(refresh) {
        setRequest({ key: request.key + 1, refresh: refresh === true })
      }

      function toggleProvider(provider) {
        setExpanded(function (prev) {
          var next = {}
          var keys = Object.keys(prev)
          for (var i = 0; i < keys.length; i++) next[keys[i]] = prev[keys[i]]
          next[provider] = !prev[provider]
          return next
        })
      }

      function startEdit(provider, model) {
        var info = priceInfoFor(cfg, provider, model)
        var base = info.override !== null ? info.override : info.official
        var mode = info.override !== null ? 'custom' : (info.official !== null ? 'official' : 'custom')
        var preset = base !== null ? (presetForEntry(base, model) || 'custom') : 'custom'
        setEditing({ provider: provider, model: model })
        setEditor({
          mode: mode,
          preset: preset,
          draft: {
            input: base !== null ? String(base.input) : '0',
            cacheRead: base !== null ? String(base.cacheRead) : '0',
            output: base !== null ? String(base.output) : '0',
          },
        })
        setPageMsg('')
      }

      function cancelEdit() {
        setEditing(null)
        setEditor(null)
        setPageMsg('')
      }

      function changeMode(nextMode) {
        setPageMsg('')
        setEditor(function (prev) {
          if (!prev) return prev
          return {
            mode: nextMode,
            preset: prev.preset,
            draft: { input: prev.draft.input, cacheRead: prev.draft.cacheRead, output: prev.draft.output },
          }
        })
      }

      function changePreset(id) {
        setPageMsg('')
        setEditor(function (prev) {
          if (!prev) return prev
          var next = {
            mode: prev.mode,
            preset: id,
            draft: { input: prev.draft.input, cacheRead: prev.draft.cacheRead, output: prev.draft.output },
          }
          if (id !== 'custom') {
            var preset = findPreset(id)
            if (preset) {
              next.draft = {
                input: String(preset.input),
                cacheRead: String(preset.cacheRead),
                output: String(preset.output),
              }
            }
          }
          return next
        })
      }

      function changeDraft(key, value) {
        setPageMsg('')
        setEditor(function (prev) {
          if (!prev) return prev
          var draft = { input: prev.draft.input, cacheRead: prev.draft.cacheRead, output: prev.draft.output }
          draft[key] = value
          return { mode: prev.mode, preset: 'custom', draft: draft }
        })
      }

      function applyModels(nextModels, okMessage, onSuccess) {
        if (!writable) {
          setPageMsg('当前价格表为只读，无法保存')
          return
        }
        var next = {
          enabled: cfg.enabled,
          currency: cfg.currency,
          perTokens: cfg.perTokens,
          decimals: cfg.decimals,
          tzOffset: cfg.tzOffset,
          models: nextModels,
        }
        setSaving(true)
        setPageMsg('保存中…')
        store.save(next).then(function (ok) {
          setSaving(false)
          if (!ok) {
            setPageMsg('保存失败：' + (store.getSnapshot().message || '未知原因'))
            return
          }
          setPageMsg(okMessage)
          if (typeof onSuccess === 'function') onSuccess()
          reloadStats(false)
        }, function (err) {
          setSaving(false)
          setPageMsg('保存失败：' + (err && err.message ? err.message : String(err)))
        })
      }

      function restoreOfficial(provider, model) {
        if (!findOfficialEntry(cfg, model)) {
          setPageMsg('该模型没有官方默认价，无法恢复')
          return
        }
        var models = removeProviderOverride(cfg.models, provider, model)
        applyModels(models, '已恢复跟随官方默认价并重算')
      }

      function saveEdit() {
        if (!editing || !editor) return
        var provider = editing.provider
        var model = editing.model
        if (editor.mode === 'official') {
          if (!findOfficialEntry(cfg, model)) {
            setPageMsg('该模型没有官方默认价，请选择自定义单价')
            return
          }
          var officialModels = removeProviderOverride(cfg.models, provider, model)
          applyModels(officialModels, '已恢复跟随官方默认价并重算', cancelEdit)
          return
        }
        var keys = ['input', 'cacheRead', 'output']
        var prices = {}
        for (var i = 0; i < keys.length; i++) {
          var raw = String(editor.draft[keys[i]]).trim()
          var value = raw === '' ? NaN : Number(raw)
          if (!isFinite(value) || value < 0) {
            setPageMsg('单价需为不小于 0 的数字')
            return
          }
          prices[keys[i]] = value
        }
        var nextModels = buildModelsForSave(cfg, provider, model, prices, editor.preset)
        var followsOfficial = '已保存自定义单价并重算'
        if (findProviderOverride({ models: nextModels }, provider, model) === null
          && findOfficialEntry({ models: nextModels }, model) !== null) {
          followsOfficial = '保存的价格与官方默认价一致，已恢复跟随官方默认价'
        }
        applyModels(nextModels, followsOfficial, cancelEdit)
      }

      function renderPriceEditor(provider, model, data) {
        if (!editor) return null
        var official = findOfficialEntry(cfg, model)
        var modeSelect = h('label', { className: 'dtci-field' },
          h('span', null, '计价方式'),
          h('select', {
            className: 'dtci-input dtci-select',
            value: editor.mode,
            onChange: function (event) { changeMode(event.target.value) },
          },
            h('option', { value: 'official', disabled: official === null },
              official !== null
                ? '跟随官方默认价（' + describeEntryPrice(official) + '）'
                : '跟随官方默认价（未配置官方价）'),
            h('option', { value: 'custom' }, '自定义单价')))
        var customFields = editor.mode === 'custom'
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('label', { className: 'dtci-preset-row' },
                h('span', { className: 'dtci-field-label' }, '价格预设'),
                h('select', {
                  className: 'dtci-input dtci-select',
                  value: editor.preset,
                  onChange: function (event) { changePreset(event.target.value) },
                }, PRICE_PRESETS.map(function (item) {
                  return h('option', { key: item.id, value: item.id }, item.label)
                }))),
              h('div', { className: 'dtci-grid' },
                h('label', { className: 'dtci-field' },
                  h('span', null, '输入价格'),
                  h('input', {
                    className: 'dtci-input',
                    type: 'number', step: 'any', min: '0',
                    value: editor.draft.input,
                    onChange: function (event) { changeDraft('input', event.target.value) },
                  })),
                h('label', { className: 'dtci-field' },
                  h('span', null, '缓存命中'),
                  h('input', {
                    className: 'dtci-input',
                    type: 'number', step: 'any', min: '0',
                    value: editor.draft.cacheRead,
                    onChange: function (event) { changeDraft('cacheRead', event.target.value) },
                  })),
                h('label', { className: 'dtci-field' },
                  h('span', null, '输出价格'),
                  h('input', {
                    className: 'dtci-input',
                    type: 'number', step: 'any', min: '0',
                    value: editor.draft.output,
                    onChange: function (event) { changeDraft('output', event.target.value) },
                  }))))
          : null
        return h('div', { className: 'dtci-editor-inline' },
          h('div', { className: 'dtci-editor-title' },
            '调整「' + statsProviderName(data, provider) + '」下的模型 ' + model + ' 的单价'),
          modeSelect,
          customFields,
          h('div', { className: 'dtci-actions' },
            h('button', {
              type: 'button',
              className: 'dtci-btn dtci-btn-primary',
              disabled: saving || !writable,
              onClick: saveEdit,
            }, saving ? '保存中…' : '保存并重算'),
            h('button', {
              type: 'button',
              className: 'dtci-btn',
              disabled: saving,
              onClick: cancelEdit,
            }, '取消'),
            !writable ? h('span', { className: 'dtci-msg' }, '当前为只读，无法保存') : null),
          h('div', { className: 'dtci-hint' },
            '保存只改「' + statsProviderName(data, provider) + '」下这个模型的单价，官方默认价和其他来源不受影响；选择「跟随官方默认价」并保存会删除该来源的自定义单价。'))
      }

      function renderModelRow(provider, model, data) {
        var info = priceInfoFor(cfg, provider, model.model)
        var mode = info.mode
        var tagClass = 'dtci-price-tag' + (mode === 'custom' ? ' dtci-price-tag-custom' : (mode === 'unknown' ? ' dtci-price-tag-unknown' : ''))
        var modeText = mode === 'custom' ? '自定义单价' : (mode === 'official' ? '官方默认价' : '未配置单价')
        var priceLine = info.effective ? describeEntryPrice(info.effective) : '未配置单价'
        var costText = info.effective ? formatMoney(model.cost, cfg) : '未配置单价'
        var unknownText = info.effective && model.unknownSamples > 0
          ? h('div', { className: 'dtci-price-line' }, '含 ' + formatTokens(model.unknownSamples) + ' 个未计价样本')
          : null
        var isEditing = editing && editing.provider === provider && editing.model === model.model
        var rows = []
        rows.push(h('tr', { key: 'm-' + model.model, className: 'dtci-model-tr' },
          h('td', null,
            h('div', { className: 'dtci-model-name' }, model.model || '(未知模型)'),
            h('div', { className: 'dtci-price-line' }, priceLine)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(model.input)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(model.cacheRead)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(model.cacheWrite)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(model.output)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(tokenTotal(model))),
          h('td', { className: 'dtci-stats-num' }, costText, unknownText),
          h('td', null, h('span', { className: tagClass }, modeText)),
          h('td', { className: 'dtci-stats-num' },
            h('button', {
              type: 'button',
              className: 'dtci-btn dtci-btn-quiet',
              onClick: function () { startEdit(provider, model.model) },
            }, '改价'),
            mode === 'custom' && info.official !== null
              ? h('button', {
                  type: 'button',
                  className: 'dtci-btn dtci-btn-quiet',
                  disabled: saving || !writable,
                  onClick: function () { restoreOfficial(provider, model.model) },
                }, '恢复官方价')
              : null)))
        if (isEditing) {
          rows.push(h('tr', { key: 'editor-' + model.model, className: 'dtci-editor-row' },
            h('td', { colSpan: 9 }, renderPriceEditor(provider, model.model, data))))
        }
        return rows
      }

      function renderProviderDetail(provider, data) {
        var models = Array.isArray(provider.models) ? provider.models : []
        if (models.length === 0) return h('div', { className: 'dtci-hint', style: { padding: '8px 12px' } }, '该来源暂无模型明细')
        var rows = []
        for (var i = 0; i < models.length; i++) {
          var rendered = renderModelRow(provider.provider, models[i], data)
          for (var j = 0; j < rendered.length; j++) rows.push(rendered[j])
        }
        return h('div', { className: 'dtci-stats-scroll' },
          h('table', { className: 'dtci-stats-table dtci-model-table' },
            h('thead', null, h('tr', null,
              h('th', null, '模型 / 当前单价'),
              h('th', { className: 'dtci-stats-num' }, '未缓存输入'),
              h('th', { className: 'dtci-stats-num' }, '缓存命中'),
              h('th', { className: 'dtci-stats-num' }, '缓存写入'),
              h('th', { className: 'dtci-stats-num' }, '输出'),
              h('th', { className: 'dtci-stats-num' }, '合计 tokens'),
              h('th', { className: 'dtci-stats-num' }, '估算花费'),
              h('th', null, '计价方式'),
              h('th', { className: 'dtci-stats-num' }, '操作'))),
            h('tbody', null, rows)))
      }

      var data = load.data
      var providerList = data && Array.isArray(data.providers) ? data.providers : EMPTY_ARRAY
      var totals = data && data.totals ? data.totals : EMPTY_OBJECT
      var modelCount = 0
      for (var mi = 0; mi < providerList.length; mi++) {
        modelCount += Array.isArray(providerList[mi].models) ? providerList[mi].models.length : 0
      }
      var providerRows = []
      providerList.forEach(function (provider) {
        var key = provider.provider
        var isOpen = expanded[key] === true
        var summary = h('tr', {
          key: 'provider-' + key,
          className: 'dtci-provider-row',
          onClick: function () { toggleProvider(key) },
          'aria-expanded': isOpen,
        },
          h('td', null,
            h('div', { className: 'dtci-provider-name' },
              statsProviderName(data, key),
              h('span', { className: 'dtci-stats-toggle' }, isOpen ? ' ▾ 收起' : ' ▸ 展开与改价')),
            key !== '' ? h('div', { className: 'dtci-provider-id' }, 'provider: ' + key) : null),
          h('td', { className: 'dtci-stats-num' }, formatTokens(provider.input)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(provider.cacheRead)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(provider.cacheWrite)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(provider.output)),
          h('td', { className: 'dtci-stats-num' }, formatTokens(tokenTotal(provider))),
          h('td', { className: 'dtci-stats-num' },
            provider.unknownSamples > 0 && provider.cost === 0 ? '未配置单价' : formatMoney(provider.cost, cfg),
            provider.unknownSamples > 0
              ? h('div', { className: 'dtci-price-line' }, '含 ' + formatTokens(provider.unknownSamples) + ' 个未计价样本')
              : null),
          h('td', { className: 'dtci-stats-num' }, formatTokens(provider.samples)))
        providerRows.push(summary)
        if (isOpen) {
          providerRows.push(h('tr', { key: 'provider-detail-' + key, className: 'dtci-editor-row' },
            h('td', { colSpan: 8 }, renderProviderDetail(provider, data))))
        }
      })

      var head = h('div', { className: 'dtci-stats-head' },
        h('div', null,
          h('h3', { className: 'dtci-stats-title' }, '按来源统计'),
          h('div', { className: 'dtci-stats-sub' },
            '聚合本机全部会话日志中 assistant/message 的用量，按 API 来源（provider）与模型汇总。首次打开会扫描全部会话并缓存结果，之后打开直接显示缓存；点「刷新统计」只增量读取新增或有变化的会话。金额按当前价格表估算，不是服务商账单；默认每个来源都按官方默认价，展开来源可为个别模型设置自定义单价。')),
        h('div', { className: 'dtci-stats-actions' },
          pageMsg ? h('span', { className: 'dtci-stats-notice', role: 'status' }, pageMsg) : null,
          h('button', {
            type: 'button',
            className: 'dtci-btn',
            disabled: load.status === 'computing' || load.status === 'loading' || load.refreshing === true,
            onClick: function () {
              setPageMsg('')
              reloadStats(true)
            },
          }, load.status === 'computing' || load.status === 'loading' || load.refreshing === true ? '刷新中…' : '刷新统计')))

      var body = null
      if (!data) {
        if (load.status === 'error') {
          body = h('div', { className: 'dtci-stats-panel', style: { padding: '14px' } },
            h('div', { className: 'dtci-stats-error' }, '读取统计失败：' + load.error),
            h('div', { className: 'dtci-actions' },
              h('button', { type: 'button', className: 'dtci-btn', onClick: function () { reloadStats(true) } }, '重试')))
        } else {
          var progressText = load.progress && load.progress.total > 0
            ? '（' + load.progress.done + ' / ' + load.progress.total + ' 个会话）'
            : ''
          body = h('div', { className: 'dtci-stats-panel', style: { padding: '14px' } },
            h('div', { className: 'dtci-stats-notice' },
              load.status === 'computing'
                ? '正在扫描会话日志并统计用量，首次读取需要一点时间…' + progressText
                : '正在读取会话用量…'))
        }
      } else {
        var totalTokens = tokenTotal(totals)
        var timeText = data.timeRange
          ? statsDate(data.timeRange.from, cfg.tzOffset) + ' ~ ' + statsDate(data.timeRange.to, cfg.tzOffset)
          : '—'
        var cards = h('div', { className: 'dtci-stats-cards' },
          h('div', { className: 'dtci-card' },
            h('div', { className: 'dtci-card-label' }, '总 tokens'),
            h('div', { className: 'dtci-card-value' }, formatTokens(totalTokens)),
            h('div', { className: 'dtci-card-sub' },
              '输入 ' + formatTokens(totals.input) + ' · 缓存命中 ' + formatTokens(totals.cacheRead) + ' · 输出 ' + formatTokens(totals.output))),
          h('div', { className: 'dtci-card' },
            h('div', { className: 'dtci-card-label' }, '估算花费'),
            h('div', { className: 'dtci-card-value' }, formatMoney(totals.cost, cfg)),
            h('div', { className: 'dtci-card-sub' },
              '按当前价格表估算' + (totals.unknownSamples > 0 ? '，另有 ' + formatTokens(totals.unknownSamples) + ' 个未计价样本' : ''))),
          h('div', { className: 'dtci-card' },
            h('div', { className: 'dtci-card-label' }, '来源 / 模型'),
            h('div', { className: 'dtci-card-value' }, formatTokens(providerList.length) + ' / ' + formatTokens(modelCount)),
            h('div', { className: 'dtci-card-sub' }, '已扫描 ' + formatTokens(data.sessions) + ' 个会话，' + formatTokens(totals.samples) + ' 个样本')),
          h('div', { className: 'dtci-card' },
            h('div', { className: 'dtci-card-label' }, '时间范围（UTC' + (num(cfg.tzOffset, 8) >= 0 ? '+' : '') + num(cfg.tzOffset, 8) + '）'),
            h('div', { className: 'dtci-card-value', style: { fontSize: '12px', lineHeight: '18px' } }, timeText),
            h('div', { className: 'dtci-card-sub' }, '统计于 ' + statsDate(data.scannedAt || data.generatedAt, cfg.tzOffset) + (load.refreshing ? ' · 正在检查新增调用…' : ''))))
        var summaryTable = h('table', { className: 'dtci-stats-table dtci-provider-table' },
          h('thead', null, h('tr', null,
            h('th', null, '来源（点击展开模型与改价）'),
            h('th', { className: 'dtci-stats-num' }, '未缓存输入'),
            h('th', { className: 'dtci-stats-num' }, '缓存命中'),
            h('th', { className: 'dtci-stats-num' }, '缓存写入'),
            h('th', { className: 'dtci-stats-num' }, '输出'),
            h('th', { className: 'dtci-stats-num' }, '合计 tokens'),
            h('th', { className: 'dtci-stats-num' }, '估算花费'),
            h('th', { className: 'dtci-stats-num' }, '样本'))),
          h('tbody', null,
            providerRows.length > 0
              ? providerRows
              : h('tr', null, h('td', { colSpan: 8, className: 'dtci-hint', style: { padding: '12px' } }, '还没有可统计的用量样本'))))
        var statusNotice = null
        if (load.status === 'error') {
          statusNotice = h('div', { className: 'dtci-stats-error' },
            '刷新统计失败：' + load.error + '（显示的是上次缓存数据）')
        }
        body = h(React.Fragment, null,
          cards,
          statusNotice,
          h('div', { className: 'dtci-stats-panel' }, summaryTable),
          h('div', { className: 'dtci-hint' },
            '单价口径：' + (cfg.currency || '¥') + ' / 每 ' + formatTokens(cfg.perTokens) + ' tokens；'
            + '仅统计有 usage 的 assistant/message（含子会话），被替换的副本不计，缓存写入缺失时按 0；'
            + '历史内部代理来源 native-video、modlens-jiyuanlvdong 已归并到基元律动（jiyuanlvdong）计费；'
            + '用量缓存保存在 ~/.dsh/cost-attendant/usage-cache.json，打开本页不重新扫描；刷新时按会话持久化版本号跳过未变化的会话，只重读新增/变化中的会话；改价即时重算不重读日志。'))
      }

      return h('div', { className: 'dtci-stats' }, head, body)
    }

    /* ────────────────────────── 装配 ────────────────────────── */

    function ensureStyle() {
      if (typeof document === 'undefined' || !document.head) return function () {}
      var existing = document.getElementById(CSS_TAG_ID)
      if (existing) {
        existing.textContent = CSS
        return function () {}
      }
      var tag = document.createElement('style')
      tag.id = CSS_TAG_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
      return function () {
        if (tag.parentNode) tag.parentNode.removeChild(tag)
      }
    }

    function apply(ctx) {
      var form = null
      try {
        var forms = typeof ctx.get === 'function' ? ctx.get('configForms') : null
        if (forms && typeof forms.get === 'function') form = forms.get(SETTINGS_NS)
      } catch (err) {
        form = null
      }
      var store = createStore(form)
      STORE = store

      var sessions = null
      try {
        sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
        if (sessions) SESSIONS = sessions
      } catch (err) {
        sessions = null
      }
      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['sessions'], function (scope) {
            try {
              var lateSessions = scope && typeof scope.get === 'function' ? scope.get('sessions') : null
              if (lateSessions) SESSIONS = lateSessions
            } catch (err) { /* keep the cached subagent usage if unavailable */ }
          })
        }
      } catch (err) { /* ctx.inject is optional in tests */ }

      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['configForms'], function (scope) {
            try {
              var late = scope && typeof scope.get === 'function' ? scope.get('configForms') : null
              if (late && typeof late.get === 'function') store.attachForm(late.get(SETTINGS_NS))
            } catch (err) { /* keep the default price table if the form is late or missing */ }
          })
        }
      } catch (err) { /* ctx.inject is optional in tests */ }

      ctx.effect(function () {
        return ensureStyle()
      }, 'turn-cost-inline: style')

      ctx.effect(function () {
        return function () {
          store.dispose()
          if (STORE === store) STORE = null
          if (sessions && SESSIONS === sessions) SESSIONS = null
        }
      }, 'turn-cost-inline: store')

      ctx.slots.inject('conversation.chat.turnTail', function () {
        return ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'cost-attendant',
          order: 100,
        }, CostTail)
      })

      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_SECTION_ID,
          order: 16,
          label: '花费统计',
        }, CostStatsPage)
      })
    }

    exports.apply = apply
    exports.inject = ['slots', 'sessions']
    exports.__internals = {
      SETTINGS_NS: SETTINGS_NS,
      SETTINGS_SECTION_ID: SETTINGS_SECTION_ID,
      STATS_API: STATS_API,
      PROJECTION_KEY: PROJECTION_KEY,
      PRICE_PRESETS: PRICE_PRESETS,
      DEEPSEEK_PEAK_RULES: DEEPSEEK_PEAK_RULES,
      isDeepseekFlashModel: isDeepseekFlashModel,
      LEGACY_PROVIDER_ALIASES: LEGACY_PROVIDER_ALIASES,
      canonicalProvider: canonicalProvider,
      defaultConfig: defaultConfig,
      defaultModels: defaultModels,
      sanitizeConfig: sanitizeConfig,
      sanitizeModel: sanitizeModel,
      findEntry: findEntry,
      findOfficialIndex: findOfficialIndex,
      findExactIndex: findExactIndex,
      findOfficialEntry: findOfficialEntry,
      findProviderOverride: findProviderOverride,
      priceInfoFor: priceInfoFor,
      removeProviderOverride: removeProviderOverride,
      findIndexForSave: findIndexForSave,
      parseHM: parseHM,
      wallClock: wallClock,
      ruleMatches: ruleMatches,
      resolveUnitPrices: resolveUnitPrices,
      normalizeUsage: normalizeUsage,
      computeTurnCost: computeTurnCost,
      collectChildUsages: collectChildUsages,
      computeChildSummaries: computeChildSummaries,
      selectChildProjections: selectChildProjections,
      childProjectionEqual: childProjectionEqual,
      childLabel: childLabel,
      formatMoney: formatMoney,
      formatTokens: formatTokens,
      buildOps: buildOps,
      buildModelsForSave: buildModelsForSave,
      presetForModel: presetForModel,
      presetForEntry: presetForEntry,
      entryMatchesPreset: entryMatchesPreset,
      rulesMatchPreset: rulesMatchPreset,
      findPreset: findPreset,
      createStore: createStore,
      CostTail: CostTail,
      CostStatsPage: CostStatsPage,
      statsFetch: statsFetch,
      describeEntryPrice: describeEntryPrice,
      statsProviderName: statsProviderName,
    }
    return module.exports
  },
})
