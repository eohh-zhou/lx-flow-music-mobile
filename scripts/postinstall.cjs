const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
// The pinned TrackPlayer Git package excludes its TS source and requires a
// prepare step to produce lib/. Keep the exact pinned source locally so a fresh
// install can reproduce that output without nested dependency installations.
const source = path.join(root, 'vendor/react-native-track-player/src')
const output = path.join(root, 'node_modules/react-native-track-player/lib')
function compile(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) { compile(file); continue }
    if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue
    const destination = path.join(output, path.relative(source, file).replace(/\.ts$/, '.js'))
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.writeFileSync(destination, ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS } }).outputText)
  }
}
compile(source)
// Use the pinned TypeScript source for types too. A fresh checkout must not
// depend on ignored declaration output left over from a previous local build.
fs.cpSync(source, path.join(root, 'node_modules/react-native-track-player/src'), { recursive: true })
const trackPackage = path.join(root, 'node_modules/react-native-track-player/package.json')
const track = JSON.parse(fs.readFileSync(trackPackage, 'utf8'))
track.types = 'src/index.ts'
fs.writeFileSync(trackPackage, JSON.stringify(track, null, 2) + '\n')
// This pinned package ships its TS source but no generated declarations. Point
// TypeScript at that exact source (Metro already uses its react-native entry).
const metadataPackage = path.join(root, 'node_modules/react-native-local-media-metadata/package.json')
const metadata = JSON.parse(fs.readFileSync(metadataPackage, 'utf8'))
metadata.types = 'src/index.ts'
fs.writeFileSync(metadataPackage, JSON.stringify(metadata, null, 2) + '\n')
require('../patchMediaLayout')
// Builds use the explicitly configured JDK 17, avoiding a second JDK resolver
// and making the toolchain independent of Gradle Plugin Portal availability.
const gradleSettings = path.join(root, 'node_modules/@react-native/gradle-plugin/settings.gradle.kts')
fs.writeFileSync(gradleSettings, fs.readFileSync(gradleSettings, 'utf8').replace(/plugins \{ id\("org\.gradle\.toolchains\.foojay-resolver-convention"\)\.version\("0\.5\.0"\) \}\s*/, ''))
console.log('LX Flow Mobile: pinned TrackPlayer compiled and notification layout patched')
