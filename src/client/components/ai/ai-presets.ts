export interface AIPreset {
  id: string
  nameAI: string
  baseURLAI: string
  baseURLAIs?: readonly string[]
  apiPathAI: string
  modelAI: string
  modelAIs?: readonly (string | { value: string })[]
  authHeaderNameAI: string
  apiKeyAI?: string
  pinned?: boolean
  siteUrl?: string
  siteUrlIsReferral?: boolean
  ignoreCachedModels?: boolean
  requiresApiKey?: boolean
}

type PresetEndpoint = Pick<AIPreset, 'baseURLAI'> & Partial<AIPreset>
type BaseURL = string | null | undefined

export const defaultAIPresets: AIPreset[] = [
  {
    id: 'x6',
    nameAI: 'x6.ai',
    baseURLAI: 'https://api.x6.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek/deepseek-flash-discount',
    pinned: true,
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://console.x6.ai/register?code=5LRJSi67',
    modelAIs: [
      { value: 'deepseek/deepseek-flash-discount' }
    ]
  },
  {
    id: 'shengsuanyun',
    nameAI: 'Shengsuanyun',
    baseURLAI: 'https://router.shengsuanyun.com/api/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek/deepseek-v4.1-flash-1214',
    pinned: true,
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://www.shengsuanyun.com/zh/?from=Electerm',
    modelAIs: [
      { value: 'deepseek/deepseek-v4.1-flash-1214' },
      { value: 'deepseek/deepseek-v4.1-flash' }
    ]
  },
  {
    id: 'trymorse',
    nameAI: 'Morse',
    baseURLAI: 'https://inference.trymorse.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek/deepseek-v4.1-flash-1214',
    pinned: true,
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://trymorse.ai/inference?src=aff-electerm',
    siteUrlIsReferral: true,
    modelAIs: [
      { value: 'deepseek/deepseek-v4.1-flash-1214' },
      { value: 'deepseek/deepseek-v4.1-flash' },
      { value: 'moonshotai/kimi-k3.1-pro' },
      { value: 'qwen/qwen3-coder' }
    ]
  },
  {
    id: 'infistar',
    nameAI: 'Infistar',
    baseURLAI: 'https://infistar.cc/v1',
    // Both hosts serve the same gateway. The first one is the default, the
    // others are offered in the API URL picker.
    baseURLAIs: [
      'https://infistar.cc/v1',
      'https://infistar.ai/v1'
    ],
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-v4.1-flash',
    pinned: true,
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://www.infistar.cc/register?aff=4R4JT29X&ref_source=link',
    siteUrlIsReferral: true,
    modelAIs: [
      { value: 'deepseek-v4.1-flash' },
      { value: 'claude-sonnet-5-5' }
    ]
  },
  {
    id: 'packycode',
    nameAI: 'PackyCode',
    baseURLAI: 'https://cf.api.fan/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-flash',
    pinned: true,
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://www.packyapi.ai/register?aff=DOZI',
    siteUrlIsReferral: true,
    modelAIs: [
      { value: 'deepseek-flash' }
    ]
  },
  {
    id: 'apimart',
    nameAI: 'ApiMart',
    pinned: true,
    baseURLAI: 'https://api.apimart.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-v4.1-flash',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://go.apimart.ai/gh-electerm'
  },
  {
    id: 'ApiSmart',
    nameAI: 'ApiSmart',
    pinned: true,
    baseURLAI: 'https://gw.apismart.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'kimi-k3',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://apismart.ai/?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'fluxionai',
    nameAI: 'Sidrune',
    baseURLAI: 'https://sidrune.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-v4-1-flash',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://fluxionai.space/register?source=github&campaign=github-sidrune-electerm&promo=SDRELECTERM&aff=7H7DERHU3GFF'
  },
  {
    id: 'atlascloud',
    nameAI: 'AtlasCloud',
    baseURLAI: 'https://api.atlascloud.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-ai/deepseek-v4.1-flash-1214',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://www.atlascloud.ai?ref=PCAEL2',
    modelAIs: [
      { value: 'deepseek-ai/deepseek-v4.1-flash-1214' },
      { value: 'deepseek-ai/deepseek-v4.1-flash' },
      { value: 'zai-org/glm-5.4' },
      { value: 'moonshotai/kimi-k3.1-pro' }
    ]
  },
  {
    id: 'siliconflow',
    nameAI: 'SiliconFlow',
    baseURLAI: 'https://api.siliconflow.cn/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-ai/DeepSeek-V4.1-Flash',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://cloud.siliconflow.cn/i/Xa85Yz6R'
  },
  {
    id: 'deepseek',
    nameAI: 'DeepSeek',
    baseURLAI: 'https://api.deepseek.com',
    baseURLAIs: ['https://api.deepseek.com', 'https://api.deepseek.com/v1'],
    apiPathAI: '/chat/completions',
    // DeepSeek serves the current V4.1 Flash release under this rolling ID.
    modelAI: 'deepseek-flash',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://platform.deepseek.com/api_keys?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'openai',
    nameAI: 'OpenAI',
    baseURLAI: 'https://api.openai.com/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'gpt-6.3-astra',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://platform.openai.com/api-keys?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'anthropic',
    nameAI: 'Anthropic Claude',
    baseURLAI: 'https://api.anthropic.com/v1',
    apiPathAI: '/messages',
    modelAI: 'claude-sonnet-5-5',
    authHeaderNameAI: 'x-api-key',
    modelAIs: [
      { value: 'claude-sonnet-5-5' },
      { value: 'claude-opus-5-5' },
      { value: 'claude-haiku-5-5' }
    ],
    siteUrl: 'https://console.anthropic.com/settings/keys?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'openrouter',
    nameAI: 'OpenRouter',
    baseURLAI: 'https://openrouter.ai/api/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'openai/gpt-6-luna',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://openrouter.ai/keys?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'orcarouter',
    nameAI: 'OrcaRouter',
    baseURLAI: 'https://api.orcarouter.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'orcarouter/free',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://www.orcarouter.ai/ref/ref_2c4884ca28b88a82593f'
  },
  {
    id: 'google',
    nameAI: 'Google Gemini',
    baseURLAI: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiPathAI: '/chat/completions',
    modelAI: 'gemini-4-hydrogen',
    authHeaderNameAI: 'Authorization: Bearer',
    siteUrl: 'https://aistudio.google.com/apikey'
  },
  {
    id: 'groq',
    nameAI: 'Groq',
    baseURLAI: 'https://api.groq.com/openai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'openai/gpt-oss-120b',
    authHeaderNameAI: 'Authorization: Bearer'
  },
  {
    id: 'together',
    nameAI: 'Together AI',
    baseURLAI: 'https://api.together.ai/v1',
    baseURLAIs: ['https://api.together.ai/v1', 'https://api.together.xyz/v1'],
    apiPathAI: '/chat/completions',
    modelAI: 'deepseek-ai/DeepSeek-V4.1-Flash',
    authHeaderNameAI: 'Authorization: Bearer'
  },
  {
    id: 'mistral',
    nameAI: 'Mistral AI',
    baseURLAI: 'https://api.mistral.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'mistral-large-4-0',
    authHeaderNameAI: 'Authorization: Bearer'
  },
  {
    id: 'minimax-global',
    nameAI: 'MiniMax (Global)',
    baseURLAI: 'https://api.minimax.io/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'MiniMax-M4',
    authHeaderNameAI: 'Authorization: Bearer',
    // MiniMax returns retired models next to the current ones, so the preset
    // keeps its own suggestions instead of the fetched/cached list.
    ignoreCachedModels: true,
    modelAIs: [
      { value: 'MiniMax-M4' },
      { value: 'MiniMax-M3.1-Flash' },
      { value: 'MiniMax-M3' }
    ],
    siteUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'minimax-cn',
    nameAI: 'MiniMax (China)',
    baseURLAI: 'https://api.minimax.cn/v1',
    // The same endpoint is documented under the older minimaxi.com host.
    baseURLAIs: [
      'https://api.minimax.cn/v1',
      'https://api.minimaxi.com/v1'
    ],
    apiPathAI: '/chat/completions',
    modelAI: 'MiniMax-M4',
    authHeaderNameAI: 'Authorization: Bearer',
    ignoreCachedModels: true,
    modelAIs: [
      { value: 'MiniMax-M4' },
      { value: 'MiniMax-M3.1-Flash' },
      { value: 'MiniMax-M3' }
    ],
    siteUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key?utm_source=electerm_app&utm_medium=link&utm_campaign=electerm'
  },
  {
    id: 'xai',
    nameAI: 'xAI (Grok)',
    baseURLAI: 'https://api.x.ai/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'grok-4.7',
    authHeaderNameAI: 'Authorization: Bearer'
  },
  {
    id: 'perplexity',
    nameAI: 'Perplexity',
    baseURLAI: 'https://api.perplexity.ai',
    apiPathAI: '/v1/responses',
    modelAI: 'perplexity/sonar',
    authHeaderNameAI: 'Authorization: Bearer'
  },
  {
    id: 'moonshot',
    nameAI: 'Moonshot (Kimi)',
    baseURLAI: 'https://api.moonshot.cn/v1',
    apiPathAI: '/chat/completions',
    modelAI: 'kimi-k3.1-pro',
    authHeaderNameAI: 'Authorization: Bearer'
  }
]

export function formatAIPresetLinkLabel (label: string, preset?: Partial<AIPreset> | null) {
  return preset?.siteUrlIsReferral === true ? `${label} (referral link)` : label
}

export function normalizeAIBaseURL (url: unknown) {
  return typeof url === 'string' ? url.trim().replace(/\/+$/, '') : ''
}

// A provider can be reachable at several hosts (Infistar's two domains,
// MiniMax's older host). `baseURLAI` stays the single value the form saves;
// the list only drives preset matching and the API URL picker.
export function getPresetBaseURLs (preset?: PresetEndpoint | null): readonly string[] {
  if (Array.isArray(preset?.baseURLAIs)) {
    return preset.baseURLAIs
  }
  return preset?.baseURLAI ? [preset.baseURLAI] : []
}

// `presets` is optional so the config form can search the list it renders,
// which also contains the build-injected custom preset. Trailing slashes and
// alternate provider hosts all have to resolve to the same preset, or its
// key link and curated model suggestions disappear.
export function findAIPreset<P extends PresetEndpoint = AIPreset> (url: BaseURL, presets: readonly (P | AIPreset)[] = defaultAIPresets) {
  const target = normalizeAIBaseURL(url)
  return presets.find(p =>
    getPresetBaseURLs(p).some(u => normalizeAIBaseURL(u) === target))
}

// Built-in provider endpoints require credentials. An injected preset can
// opt in when its endpoint also needs a key (for example, electerm desktop).
export function requiresAIKey (url: BaseURL, customPreset: PresetEndpoint | null | undefined = globalThis.window?.et?.defaultAIPreset) {
  return !!findAIPreset(url) ||
    (customPreset?.requiresApiKey === true && !!findAIPreset(url, [customPreset]))
}

// Suggestions do not constrain the editable model value or saved configurations.
// `fetched` marks a list that just came back from the API: an explicit refresh
// is the user asking for the real list, so it is merged even for presets that
// ignore cached lists. A cached list is not trusted the same way, because it can
// still hold models the provider retired since it was saved.
export function getAIModelOptions (baseURL: BaseURL, preset?: Partial<AIPreset> | null, cachedModels: readonly string[] = [], fetched = false) {
  const target = findAIPreset(baseURL) || preset
  const presetModels = (target?.modelAIs || [])
    .map(o => (typeof o === 'string' ? o : o.value))
  const values = target?.ignoreCachedModels && !fetched
    ? presetModels
    : [...presetModels, ...cachedModels]
  return [...new Set(values.filter(Boolean))].map(value => ({ value }))
}

export function getAIPresets () {
  const presets = [...defaultAIPresets]
  const customPreset = window.et?.defaultAIPreset
  if (customPreset) {
    const lastPinnedIndex = presets.reduce((maxIndex, preset, index) => {
      if (preset.pinned) {
        return index
      }
      return maxIndex
    }, -1)
    presets.splice(lastPinnedIndex + 1, 0, customPreset)
  }
  return presets
}
