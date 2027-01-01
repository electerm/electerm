const { test } = require('node:test')
const assert = require('node:assert/strict')
const { ESLint, Linter } = require('eslint')

// Exercise the layer rules in isolation, without creating a TypeScript
// program or adding intentionally broken imports to the client.
test('models and services reject UI dependencies on every client extension', async () => {
  const eslint = new ESLint({ useEslintrc: false, overrideConfigFile: 'eslint.promises.json' })
  const linter = new Linter()
  for (const layer of ['models', 'services']) {
    for (const ext of ['ts', 'tsx', 'mts']) {
      const file = 'src/client/' + layer + '/example.' + ext
      const { rules } = await eslint.calculateConfigForFile(file)
      const lint = source => linter.verify(source, {
        parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
        rules: {
          'no-restricted-imports': rules['no-restricted-imports'],
          'no-restricted-globals': rules['no-restricted-globals'] || 'off'
        }
      }).map(message => message.ruleId)
      for (const path of ['../store', '../store/index', '../../components/main/main', '../entry/basic']) {
        assert.deepEqual(lint(`import '${path}'`), ['no-restricted-imports'], file + ' ' + path)
      }
      assert.deepEqual(lint("import '../common/uid.ts'"), [])
      assert.deepEqual(lint('window.store'), layer === 'models' ? ['no-restricted-globals'] : [])
      assert.deepEqual(lint("import '../services/window'"), layer === 'models' ? ['no-restricted-imports'] : [])
    }
  }
})
