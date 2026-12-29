const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const presetsModule = import('../../client/components/ai/ai-presets.js')
const defaults = require('../../app/common/ai-config-defaults.json')

describe('x6.ai preset', () => {
  it('is the first pinned preset and uses DeepSeek Flash', async () => {
    const { defaultAIPresets } = await presetsModule
    const preset = defaultAIPresets[0]
    assert.equal(preset.id, 'x6')
    assert.equal(preset.pinned, true)
    assert.equal(preset.baseURLAI, 'https://api.x6.ai/v1')
    assert.equal(preset.modelAI, 'deepseek/deepseek-flash-discount')
    assert.equal(preset.apiPathAI, '/chat/completions')
    assert.equal(preset.authHeaderNameAI, 'Authorization: Bearer')
    assert.equal(preset.siteUrl, 'https://console.x6.ai/register?code=5LRJSi67')
  })
})

describe('Shengsuanyun default AI provider', () => {
  it('matches the shipped settings independently of preset order', async () => {
    const { defaultAIPresets } = await presetsModule
    const preset = defaultAIPresets.find(p => p.id === 'shengsuanyun')
    const { aiConfigDefaults } = await import('../../client/components/ai/ai-config-props.js')
    assert.deepEqual(aiConfigDefaults, defaults)
    assert.equal(defaults.nameAI, preset.nameAI)
    assert.equal(defaults.baseURLAI, preset.baseURLAI)
    assert.equal(defaults.modelAI, preset.modelAI)
    assert.equal(defaults.apiPathAI, preset.apiPathAI)
  })
})

describe('Built-in model selections', () => {
  it('uses the provider-specific DeepSeek V4.1 Flash IDs and aliases', async () => {
    const { defaultAIPresets } = await presetsModule
    const expected = {
      x6: 'deepseek/deepseek-flash-discount',
      shengsuanyun: 'deepseek/deepseek-v4.1-flash-1214',
      trymorse: 'deepseek/deepseek-v4.1-flash-1214',
      infistar: 'deepseek-v4.1-flash',
      packycode: 'deepseek-flash',
      apimart: 'deepseek-v4.1-flash',
      fluxionai: 'deepseek-v4-1-flash',
      atlascloud: 'deepseek-ai/deepseek-v4.1-flash-1214',
      siliconflow: 'deepseek-ai/DeepSeek-V4.1-Flash',
      deepseek: 'deepseek-flash',
      together: 'deepseek-ai/DeepSeek-V4.1-Flash'
    }
    for (const [id, model] of Object.entries(expected)) {
      assert.equal(defaultAIPresets.find(p => p.id === id)?.modelAI, model, id)
    }
  })

  it('lists the default first and excludes pre-4.1 DeepSeek suggestions', async () => {
    const { defaultAIPresets, getAIModelOptions } = await presetsModule
    for (const preset of defaultAIPresets) {
      const options = getAIModelOptions(preset.baseURLAI)
      if (options.length) assert.equal(options[0].value, preset.modelAI, preset.id)
      for (const id of [preset.modelAI, ...options.map(m => m.value)]) {
        assert.doesNotMatch(id, /deepseek[-_](chat|reasoner|v[1-3]|v4[-_](flash|pro))/i, preset.id)
      }
    }
  })
})

describe('Saved AI configurations', () => {
  it('prompts on first use and requires a key for the default provider', async () => {
    const { aiConfigDefaults, isAIConfigMissing } = await import('../../client/components/ai/ai-config-props.js')
    const initial = { ...aiConfigDefaults, languageAI: 'English' }
    assert.equal(isAIConfigMissing(undefined), true)
    assert.equal(isAIConfigMissing(initial), true)
    assert.equal(isAIConfigMissing({ ...initial, apiKeyAI: '  ' }), true)
    assert.equal(isAIConfigMissing({ ...initial, apiKeyAI: 'test-key' }), false)
    assert.equal(isAIConfigMissing({ ...initial, baseURLAI: 'http://localhost:11434/v1' }), false)
    assert.equal(isAIConfigMissing({ ...initial, baseURLAI: 'https://internal.example.org/api' }), false)
  })

  it('recognizes provider aliases and an explicit key requirement on an injected preset', async () => {
    const { requiresAIKey } = await presetsModule
    const custom = { baseURLAI: 'https://ai.example.org/v1' }
    assert.equal(requiresAIKey('https://api.minimaxi.com/v1/'), true)
    assert.equal(requiresAIKey(custom.baseURLAI, custom), false)
    assert.equal(requiresAIKey(custom.baseURLAI, { ...custom, requiresApiKey: true }), true)
    assert.equal(requiresAIKey('https://api.minimaxi.com.example/v1/'), false)
  })

  it('limits transcript metadata to the selected provider and tolerates missing profiles', async () => {
    const { getAIHistoryConfig } = await import('../../client/components/ai/ai-config-props.js')
    const profile = { ...defaults, id: 'profile', apiKeyAI: 'test-key', proxyAI: 'http://user:pass@localhost' }
    const { id, nameAI, modelAI, roleAI, baseURLAI } = profile
    assert.deepEqual(getAIHistoryConfig(profile), { aiConfigId: id, nameAI, modelAI, roleAI, baseURLAI })
    assert.deepEqual(getAIHistoryConfig(undefined), {})
    assert.deepEqual(getAIHistoryConfig(null), {})
  })
})

describe('Infistar preset', () => {
  it('resolves every provider host, trailing slashes and the build-injected preset', async () => {
    const { defaultAIPresets, findAIPreset, getAIModelOptions, getPresetBaseURLs } = await presetsModule
    const infistar = defaultAIPresets.find(p => p.id === 'infistar')
    assert.equal(infistar.pinned, true)
    assert.equal(infistar.baseURLAI, 'https://infistar.cc/v1')
    assert.deepEqual(infistar.baseURLAIs, [
      'https://infistar.cc/v1',
      'https://infistar.ai/v1'
    ])
    assert.equal(infistar.aliasURLs, undefined)
    assert.equal(infistar.apiPathAI, '/chat/completions')
    assert.equal(infistar.authHeaderNameAI, 'Authorization: Bearer')
    assert.match(infistar.siteUrl, /^https:\/\/www\.infistar\.cc\/register\?aff=/)
    assert.deepEqual(getPresetBaseURLs(infistar), infistar.baseURLAIs)
    for (const url of ['https://infistar.cc/v1', 'https://infistar.cc/v1/', 'https://infistar.ai/v1', 'https://infistar.ai/v1/']) {
      assert.equal(findAIPreset(url), infistar)
      assert.deepEqual(getAIModelOptions(url, null), infistar.modelAIs)
    }
    const custom = { id: 'custom', baseURLAI: 'https://ai.example.org/api/ai' }
    assert.equal(findAIPreset('https://ai.example.org/api/ai/', [custom]), custom)
    assert.deepEqual(getPresetBaseURLs(custom), ['https://ai.example.org/api/ai'])
  })
})

describe('Multiple provider base URLs', () => {
  it('keeps one URL list per preset, with the saved URL first', async () => {
    const { defaultAIPresets, getPresetBaseURLs, findAIPreset } = await presetsModule
    for (const preset of defaultAIPresets) {
      assert.equal(preset.aliasURLs, undefined)
      const urls = getPresetBaseURLs(preset)
      assert.ok(urls.length > 0)
      assert.equal(urls[0], preset.baseURLAI)
      for (const url of urls) {
        assert.equal(findAIPreset(url), preset)
      }
    }
  })
})

describe('MiniMax presets and model suggestions', () => {
  it('defaults both direct regions to M4 and keeps the Flash and M3 alternatives', async () => {
    const { defaultAIPresets } = await presetsModule
    const presets = defaultAIPresets.filter(p => p.id.startsWith('minimax-'))
    assert.deepEqual(presets.map(p => p.baseURLAI), [
      'https://api.minimax.io/v1', 'https://api.minimax.cn/v1'
    ])
    assert.deepEqual(presets[1].baseURLAIs, [
      'https://api.minimax.cn/v1', 'https://api.minimaxi.com/v1'
    ])
    assert.equal(presets[1].aliasURLs, undefined)
    for (const preset of presets) {
      assert.equal(preset.modelAI, 'MiniMax-M4')
      assert.equal(preset.apiPathAI, '/chat/completions')
      assert.equal(preset.authHeaderNameAI, 'Authorization: Bearer')
      assert.deepEqual(preset.modelAIs, [
        { value: 'MiniMax-M4' }, { value: 'MiniMax-M3.1-Flash' }, { value: 'MiniMax-M3' }
      ])
      // Every preset needs a key page, or the API key label loses its link.
      assert.match(preset.siteUrl, /^https:\/\/platform\.minimaxi?\.(io|com)\/user-center\/basic-information\/interface-key/)
    }
  })

  it('keeps stale API/cache entries out of direct text suggestions without mutating them', async () => {
    const { getAIModelOptions } = await presetsModule
    const cached = ['MiniMax-M2.7', 'MiniMax-M3', 'MiniMax-M3.1-Flash', 'MiniMax-M4']
    for (const url of ['https://api.minimax.io/v1', 'https://api.minimax.cn/v1/', 'https://api.minimaxi.com/v1/']) {
      assert.deepEqual(getAIModelOptions(url, null, cached), [
        { value: 'MiniMax-M4' }, { value: 'MiniMax-M3.1-Flash' }, { value: 'MiniMax-M3' }
      ])
    }
    assert.deepEqual(cached, ['MiniMax-M2.7', 'MiniMax-M3', 'MiniMax-M3.1-Flash', 'MiniMax-M4'])
  })

  it('merges a freshly fetched list so the refresh button is not a no-op', async () => {
    const { getAIModelOptions } = await presetsModule
    // An explicit fetch is the user asking for the real list: it wins over the
    // curated suggestions, and it is not treated as a stale cache.
    for (const url of ['https://api.minimax.io/v1', 'https://api.minimax.cn/v1', 'https://api.minimaxi.com/v1']) {
      assert.deepEqual(getAIModelOptions(url, null, ['MiniMax-M4', 'MiniMax-M3', 'newly-listed-model'], true), [
        { value: 'MiniMax-M4' }, { value: 'MiniMax-M3.1-Flash' }, { value: 'MiniMax-M3' }, { value: 'newly-listed-model' }
      ])
    }
  })

  it('preserves custom endpoint and other provider suggestions', async () => {
    const { getAIModelOptions } = await presetsModule
    const preset = { modelAIs: ['custom-model', { value: 'saved-model' }] }
    for (const url of ['https://custom.example/v1', 'https://api.minimax.io.example/v1']) {
      assert.deepEqual(getAIModelOptions(url, preset, ['MiniMax-M2.7', 'custom-model']), [
        { value: 'custom-model' }, { value: 'saved-model' }, { value: 'MiniMax-M2.7' }
      ])
      // Reload keeps the first fetched model for other endpoints.
      assert.deepEqual(getAIModelOptions(url, null, ['fetched-model']), [{ value: 'fetched-model' }])
    }
  })
})

describe('Retired model ids in default presets', () => {
  it('does not offer models the provider has already retired', async () => {
    const { defaultAIPresets } = await presetsModule
    const retired = ['gemini-2.0-flash', 'claude-opus-4-1', 'claude-sonnet-4-5']
    for (const preset of defaultAIPresets) {
      const ids = [preset.modelAI, ...(preset.modelAIs || []).map(m => m.value)]
      for (const id of ids) {
        assert.ok(!retired.includes(id), `${preset.id} still offers retired model ${id}`)
      }
    }
  })
})

describe('AI preset referral link labels', () => {
  it('discloses the flagged links without changing their destinations', async () => {
    const { findAIPreset, formatAIPresetLinkLabel } = await presetsModule
    for (const [base, name, url] of [
      ['https://inference.trymorse.ai/v1', 'Morse', 'https://trymorse.ai/inference?src=aff-electerm'],
      ['https://infistar.cc/v1', 'Infistar', 'https://www.infistar.cc/register?aff=4R4JT29X&ref_source=link'],
      ['https://infistar.ai/v1/', 'Infistar', 'https://www.infistar.cc/register?aff=4R4JT29X&ref_source=link'],
      ['https://cf.api.fan/v1', 'PackyCode', 'https://www.packyapi.ai/register?aff=DOZI']
    ]) {
      const preset = findAIPreset(base)
      assert.equal(preset.siteUrl, url)
      assert.equal(formatAIPresetLinkLabel(`get API key from ${name}`, preset), `get API key from ${name} (referral link)`)
      assert.equal(formatAIPresetLinkLabel(`${name} · model`, preset), `${name} · model (referral link)`)
    }
  })

  it('leaves ordinary and custom provider labels unchanged', async () => {
    const { findAIPreset, formatAIPresetLinkLabel } = await presetsModule
    const ordinary = findAIPreset('https://api.openai.com/v1')
    const custom = { siteUrl: 'https://example.org/keys', baseURLAI: 'https://example.org/v1' }
    assert.equal(formatAIPresetLinkLabel('OpenAI', ordinary), 'OpenAI')
    assert.equal(formatAIPresetLinkLabel('Custom', findAIPreset(custom.baseURLAI, [custom])), 'Custom')
    assert.equal(formatAIPresetLinkLabel('Custom', undefined), 'Custom')
  })
})
