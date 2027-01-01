import { getPowerShellSpawnArgs } from '../../client/common/powershell-integration.ts'
import { mergeKeywordPreset, keywordPresets } from '../../client/common/keyword-presets.ts'

declare const settings: unknown
const args = getPowerShellSpawnArgs('pwsh', settings)
args?.[0].toUpperCase()
// @ts-expect-error Explicit commands and unsupported shells skip integration.
args.map(arg => arg.toUpperCase())

const existing = [{ color: 'red' }, null, { keyword: 'ok', color: 'green' }]
const merged = mergeKeywordPreset(existing, keywordPresets[0])
merged[0].keyword.toUpperCase()
mergeKeywordPreset(merged, keywordPresets[1])
// @ts-expect-error Preset entries must supply a pattern.
mergeKeywordPreset([], { keywords: [{ color: 'red' }] })
