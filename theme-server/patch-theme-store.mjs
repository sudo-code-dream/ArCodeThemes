#!/usr/bin/env node
// Exposes the renderer's theme store as globalThis.__ocThemeStore so the
// fud00-theme.js loader can call registerTheme / setTheme / setColorScheme.
// Idempotent. Usage: node theme-server/patch-theme-store.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGETS = [
  path.join(ROOT, 'src', 'desktop', 'out', 'renderer', 'assets'),
  path.join(ROOT, 'app', 'desktop-pkg', 'out', 'renderer', 'assets')
]

const HEAD_OLD = 'return{themeId:P(()=>XFt(n(),WB())),'
const HEAD_NEW = 'let __ocThemeStore={themeId:P(()=>XFt(n(),WB())),'
const TAIL_OLD = 'cancelPreview:()=>c({type:`preview.cancelled`})}}}'
const TAIL_NEW =
  'cancelPreview:()=>c({type:`preview.cancelled`})};' +
  'try{globalThis.__ocThemeStore=__ocThemeStore}catch{};' +
  'return __ocThemeStore}}'
const MARKER = '__ocThemeStore'

function count(haystack, needle) {
  return haystack.split(needle).length - 1
}

let failed = false

for (const dir of TARGETS) {
  if (!fs.existsSync(dir)) { console.error('missing dir: ' + dir); failed = true; continue }
  const files = fs.readdirSync(dir).filter((f) => /^main-.*\.js$/.test(f))
  if (!files.length) { console.error('no main-*.js in ' + dir); failed = true; continue }
  for (const name of files) {
    const file = path.join(dir, name)
    const text = fs.readFileSync(file, 'utf8')
    if (text.includes(MARKER)) { console.log('already patched: ' + file); continue }
    if (count(text, HEAD_OLD) !== 1 || count(text, TAIL_OLD) !== 1) {
      console.error('anchors not found exactly once in ' + file + ' (head=' + count(text, HEAD_OLD) + ' tail=' + count(text, TAIL_OLD) + ')')
      failed = true
      continue
    }
    const out = text.replace(HEAD_OLD, HEAD_NEW).replace(TAIL_OLD, TAIL_NEW)
    const tmp = file + '.check.mjs'
    fs.writeFileSync(tmp, out)
    const check = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' })
    fs.rmSync(tmp, { force: true })
    if (check.status !== 0) {
      console.error('syntax check failed, not written: ' + (check.stderr || '').slice(0, 400))
      failed = true
      continue
    }
    fs.writeFileSync(file, out)
    console.log('patched: ' + file)
  }
}

process.exit(failed ? 1 : 0)
