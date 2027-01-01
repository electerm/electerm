const fs = require('node:fs')
const { resolve } = require('node:path')
const ts = require('typescript')
const checkClientPackage = require('./check-client-package')

// Web consumers compile JSX but shouldn't need a TypeScript loader. Keep
// public paths, module boundaries and dynamic imports intact in the copy.
module.exports = async function stageClientPackage (from, clientDir) {
  fs.cpSync(from, clientDir, { recursive: true, force: false, errorOnExist: true })
  for (const file of fs.readdirSync(clientDir, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    const path = resolve(clientDir, file)
    if (!file.endsWith('.d.ts')) {
      const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.Preserve,
          verbatimModuleSyntax: true,
          rewriteRelativeImportExtensions: true
        }
      })
      if (diagnostics.length) {
        throw new Error(`${file}: ${ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n')}`)
      }
      // Fail on a JS/TS name collision instead of replacing an existing module.
      fs.writeFileSync(path.replace(/\.ts(x?)$/, '.js$1'), outputText, { flag: 'wx' })
    }
    fs.unlinkSync(path)
  }
  await checkClientPackage(clientDir)
}
