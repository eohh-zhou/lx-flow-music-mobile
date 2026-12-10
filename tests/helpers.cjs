const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
exports.loadModules = (mocks = {}, globals = {}) => {
  const cache = new Map()
  function load(file) {
    file = path.resolve(root, file)
    if (!path.extname(file)) file += '.ts'
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }; cache.set(file, module)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
    vm.runInNewContext(code, { module, exports: module.exports, console, Buffer, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, ...globals, require(name) {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      if (name.startsWith('@common/')) return load(path.resolve(root, '../src/common', name.slice(8)))
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name))
      throw new Error('Unexpected dependency: ' + name)
    } }, { filename: file })
    return module.exports
  }
  return load
}
