const fs = require('node:fs')
const { resolve } = require('node:path')
const ts = require('typescript')
const checkClientPackage = require('./check-client-package')

// Web consumers compile JSX but shouldn't need a TypeScript loader. Keep
// public paths, module boundaries and dynamic imports intact in the copy.
module.exports = async function stageClientPackage (from, clientDir) {
  fs.cpSync(from, clientDir, { recursive: true, force: false, errorOnExist: true })
  for (const file of fs.readdirSync(clientDir, { recursive: true })) {
    if (!/\.(?:[cm]js|[jt]sx?)$/.test(file)) continue
    const path = resolve(clientDir, file)
    if (file.endsWith('.d.ts')) {
      fs.unlinkSync(path)
      continue
    }
    const typescript = /\.tsx?$/.test(file)
    const source = fs.readFileSync(path, 'utf8')
    // Node tests load mixed JS/TS directly, so JS callers can also name a
    // .ts file. Let the compiler rewrite their relative module specifiers.
    if (!typescript && !/\.tsx?['"`]/.test(source)) continue
    const { outputText, diagnostics } = ts.transpileModule(source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        allowJs: true,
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
    if (typescript) {
      // Fail on a JS/TS name collision instead of replacing an existing module.
      fs.writeFileSync(path.replace(/\.ts(x?)$/, '.js$1'), outputText, { flag: 'wx' })
      fs.unlinkSync(path)
    } else {
      fs.writeFileSync(path, outputText)
    }
  }
  await checkClientPackage(clientDir)
}
