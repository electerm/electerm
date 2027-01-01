const ts = require('typescript')

// Print both mirrors with identical settings so that type annotations and
// formatting disappear but every runtime import, export and statement remains.
module.exports = src => ts.transpileModule(src, {
  compilerOptions: {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    verbatimModuleSyntax: true,
    removeComments: true
  }
}).outputText
