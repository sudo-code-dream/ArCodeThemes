#!/usr/bin/env node
// fud00 theme server: local API + website for Arcode themes.
// Themes live on the server (data/db.json), never in local app files.
// Discord OAuth config: theme-server/config.json (or env vars).
// Usage: node theme-server/server.mjs   (PORT env to change 6767)

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const DATA = path.join(DIR, 'data')
const PUBLIC = [
  path.join(DIR, 'public'),
  path.join(DIR, '..', 'theme-server', 'public'),
  path.join(process.cwd(), 'theme-server', 'public'),
  path.join(DIR, '..', 'public'),
  path.join(process.cwd(), 'public')
].find((p) => fs.existsSync(path.join(p, 'index.html'))) || path.join(DIR, 'public')
const DB_FILE = path.join(DATA, 'db.json')
const CONFIG_FILE = path.join(DIR, 'config.json')
const ON_VERCEL = !!process.env.VERCEL
const PORT = Number(process.env.PORT) || 6767
const HOST = '127.0.0.1'

// Upstash Redis (used when both env vars are set — required on Vercel)
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '')
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || ''
const USE_REDIS = !!(REDIS_URL && REDIS_TOKEN)
const DB_KEY = process.env.FUD00_DB_KEY || 'fud00:db'

const PALETTE_KEYS = ['neutral', 'ink', 'primary', 'accent', 'success', 'warning', 'error', 'info', 'interactive', 'diffAdd', 'diffDelete']
const HEX = /^#[0-9a-fA-F]{3,8}$/
const ID_RE = /^[a-z][a-z0-9-]{1,40}$/
const DEVICE_RE = /^[a-zA-Z0-9._-]{2,64}$/
const DEFAULT_APPEARANCE = { themeId: 'volt' }
const SESSION_DAYS = 30
const COOKIE_SID = 'fud00_sid'
const COOKIE_STATE = 'fud00_oauth_state'

// --- config -----------------------------------------------------------------

if (!ON_VERCEL) {
  fs.mkdirSync(DATA, { recursive: true })
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ discordClientId: '', discordClientSecret: '', baseUrl: `http://127.0.0.1:${PORT}` }, null, 2) + '\n')
  }
}

function loadConfig() {
  let file = {}
  try { file = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } catch {}
  return {
    discordClientId: (process.env.DISCORD_CLIENT_ID || file.discordClientId || '').trim(),
    discordClientSecret: (process.env.DISCORD_CLIENT_SECRET || file.discordClientSecret || '').trim(),
    baseUrl: (process.env.BASE_URL || file.baseUrl || `http://127.0.0.1:${PORT}`).replace(/\/+$/, '')
  }
}

let config = loadConfig()

function discordEnabled() {
  return !!(config.discordClientId && config.discordClientSecret)
}

function redirectUri() {
  return config.baseUrl + '/auth/discord/callback'
}

// --- storage ----------------------------------------------------------------

function freshDb() {
  return { themes: SEED_THEMES.map((t) => ({ ...t, applies: 0, createdAt: Date.now() })), appearances: {}, devices: {}, users: {}, sessions: {} }
}

function normalizeDb(db) {
  if (!db || !Array.isArray(db.themes)) return freshDb()
  if (!db.appearances || typeof db.appearances !== 'object') db.appearances = {}
  if (!db.devices || typeof db.devices !== 'object') db.devices = {}
  if (!db.users || typeof db.users !== 'object') db.users = {}
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}
  const now = Date.now()
  for (const sid of Object.keys(db.sessions)) {
    if (!db.sessions[sid] || (db.sessions[sid].expiresAt || 0) < now) delete db.sessions[sid]
  }
  return db
}

async function upstash(args) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    cache: 'no-store'
  })
  if (!res.ok) throw new Error('upstash http ' + res.status)
  const data = await res.json()
  if (data && data.error) throw new Error('upstash: ' + data.error)
  return data ? data.result : null
}

async function loadDb() {
  if (USE_REDIS) {
    try {
      const raw = await upstash(['GET', DB_KEY])
      if (!raw) return freshDb()
      return normalizeDb(typeof raw === 'string' ? JSON.parse(raw) : raw)
    } catch (err) {
      console.error('[fud00] redis load failed:', err && err.message ? err.message : err)
      return freshDb()
    }
  }
  try {
    return normalizeDb(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')))
  } catch {
    return freshDb()
  }
}

async function saveDb() {
  if (USE_REDIS) {
    try {
      await upstash(['SET', DB_KEY, JSON.stringify(db)])
    } catch (err) {
      console.error('[fud00] redis save failed:', err && err.message ? err.message : err)
    }
    return
  }
  const tmp = DB_FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
  fs.renameSync(tmp, DB_FILE)
}

const SEED_THEMES = [
  {
    id: 'volt',
    name: 'Volt',
    author: 'fud00',
    tags: ['blue', 'cyan', 'electric'],
    light: {
      palette: { neutral: '#f2f5fb', ink: '#101828', primary: '#2563eb', accent: '#0891b2', success: '#0e9f6e', warning: '#d99a00', error: '#dc3d4b', info: '#7c3aed', interactive: '#2563eb', diffAdd: '#a6f4c5', diffDelete: '#ffb4b4' },
      overrides: {}
    },
    dark: {
      palette: { neutral: '#070b14', ink: '#e6edf7', primary: '#5b9dff', accent: '#36d6f0', success: '#2ee6a6', warning: '#ffd166', error: '#ff6b6b', info: '#b388ff', interactive: '#4f8cff', diffAdd: '#9ff29a', diffDelete: '#fc533a' },
      overrides: {}
    }
  },
  {
    id: 'ember',
    name: 'Ember',
    author: 'fud00',
    tags: ['orange', 'warm', 'rose'],
    light: {
      palette: { neutral: '#fbf6f1', ink: '#221410', primary: '#d9480f', accent: '#c2255c', success: '#2f9e44', warning: '#e08a00', error: '#e03131', info: '#7048e8', interactive: '#d9480f', diffAdd: '#b2f2bb', diffDelete: '#ffc9c9' },
      overrides: {}
    },
    dark: {
      palette: { neutral: '#100c0a', ink: '#f4ebe4', primary: '#ff9f5a', accent: '#ff7eb6', success: '#4dd4a0', warning: '#ffc94d', error: '#ff6b6b', info: '#b197fc', interactive: '#ff9f5a', diffAdd: '#9ff29a', diffDelete: '#ff8f8f' },
      overrides: {}
    }
  },
  {
    id: 'lagoon',
    name: 'Lagoon',
    author: 'fud00',
    tags: ['teal', 'cyan', 'cool'],
    light: {
      palette: { neutral: '#eef7f8', ink: '#0b1c20', primary: '#0e7490', accent: '#0d9488', success: '#0e9f6e', warning: '#d99a00', error: '#dc3d4b', info: '#3b82f6', interactive: '#0e7490', diffAdd: '#a6f4c5', diffDelete: '#ffb4b4' },
      overrides: {}
    },
    dark: {
      palette: { neutral: '#04131a', ink: '#dbf3f9', primary: '#22d3ee', accent: '#2dd4bf', success: '#34d399', warning: '#fbbf24', error: '#fb7185', info: '#818cf8', interactive: '#22d3ee', diffAdd: '#9ff29a', diffDelete: '#fc533a' },
      overrides: {}
    }
  },
  {
    id: 'sand',
    name: 'Sand',
    author: 'fud00',
    tags: ['warm', 'sand', 'amber'],
    light: {
      palette: { neutral: '#f8f3ea', ink: '#2a1c12', primary: '#b45309', accent: '#be123c', success: '#4d7c0f', warning: '#ca8a04', error: '#dc2626', info: '#7c3aed', interactive: '#b45309', diffAdd: '#b2f2bb', diffDelete: '#ffc9c9' },
      overrides: {}
    },
    dark: {
      palette: { neutral: '#16110c', ink: '#f3e8d8', primary: '#f59e0b', accent: '#fb7185', success: '#a3e635', warning: '#facc15', error: '#f87171', info: '#a78bfa', interactive: '#f59e0b', diffAdd: '#9ff29a', diffDelete: '#fc533a' },
      overrides: {}
    }
  }
]

let db = freshDb()

// --- validation -------------------------------------------------------------

function validateTheme(input) {
  if (!input || typeof input !== 'object') return 'body must be an object'
  if (typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.length > 60) return 'bad name'
  if (input.author !== undefined && (typeof input.author !== 'string' || input.author.length > 40)) return 'bad author'
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags) || input.tags.length > 10) return 'bad tags'
    for (const t of input.tags) if (typeof t !== 'string' || t.length < 1 || t.length > 24 || !/^[a-zA-Z0-9 _-]+$/.test(t)) return 'bad tag'
  }
  for (const side of ['light', 'dark']) {
    const s = input[side]
    if (!s || typeof s !== 'object' || !s.palette || typeof s.palette !== 'object') return `bad ${side}.palette`
    for (const k of PALETTE_KEYS) {
      const v = s.palette[k]
      if (typeof v !== 'string' || !HEX.test(v)) return `bad ${side}.palette.${k}`
    }
    if (s.overrides !== undefined) {
      if (typeof s.overrides !== 'object' || s.overrides === null || Array.isArray(s.overrides)) return `bad ${side}.overrides`
      if (Object.keys(s.overrides).length > 80) return `too many ${side}.overrides`
      for (const [k, v] of Object.entries(s.overrides)) {
        if (!/^[a-zA-Z0-9-]{1,60}$/.test(k)) return `bad ${side}.overrides key`
        if (typeof v !== 'string' || v.length > 120 || /[;{}<>]/.test(v)) return `bad ${side}.overrides value`
      }
    }
  }
  return null
}

function cleanSide(side) {
  const overrides = {}
  if (side.overrides && typeof side.overrides === 'object') {
    for (const k of Object.keys(side.overrides)) overrides[k] = String(side.overrides[k])
  }
  const palette = {}
  for (const k of PALETTE_KEYS) palette[k] = String(side.palette[k]).toLowerCase()
  return { palette, overrides }
}

function slugify(name) {
  let s = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!s || !/^[a-z]/.test(s)) s = 'theme-' + s
  s = s.slice(0, 32).replace(/-+$/g, '')
  let id = s
  let n = 2
  while (db.themes.some((t) => t.id === id)) id = s + '-' + n++
  return id
}

function displayNameOf(user) {
  return (user && (user.globalName || user.username)) || 'anonymous'
}

function uploaderSummary(ownerId) {
  const u = ownerId && db.users[ownerId]
  return u ? { id: u.id, username: u.username, displayName: displayNameOf(u), avatarUrl: u.avatarUrl || '' } : null
}

function publicTheme(t) {
  return {
    id: t.id,
    name: t.name,
    author: t.author || '',
    tags: t.tags || [],
    applies: t.applies || 0,
    createdAt: t.createdAt || 0,
    uploader: uploaderSummary(t.ownerId),
    light: t.light,
    dark: t.dark
  }
}

function summarize(t) {
  const pick = (side) => ({
    bg: side.palette.neutral,
    ink: side.palette.ink,
    primary: side.palette.primary,
    accent: side.palette.accent,
    info: side.palette.info
  })
  return {
    id: t.id,
    name: t.name,
    author: t.author || '',
    tags: t.tags || [],
    applies: t.applies || 0,
    createdAt: t.createdAt || 0,
    uploader: uploaderSummary(t.ownerId),
    light: pick(t.light),
    dark: pick(t.dark)
  }
}

function appearanceFor(device) {
  const saved = db.appearances[device]
  if (!saved) return { device, ...DEFAULT_APPEARANCE, updatedAt: 0 }
  const exists = db.themes.some((t) => t.id === saved.themeId)
  if (!exists) return { device, ...DEFAULT_APPEARANCE, updatedAt: 0 }
  return { device, themeId: saved.themeId, updatedAt: saved.updatedAt || 0 }
}

const touchSavedAt = new Map()

async function touchDevice(device) {
  if (typeof device !== 'string' || !DEVICE_RE.test(device)) return
  const now = Date.now()
  db.devices[device] = { lastSeen: now }
  // Throttle Redis writes: only persist lastSeen once per 15s per device.
  if (now - (touchSavedAt.get(device) || 0) < 15000) return
  touchSavedAt.set(device, now)
  await saveDb()
}

// --- cookies & sessions -----------------------------------------------------

function parseCookies(req) {
  const out = {}
  const raw = req.headers.cookie || ''
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

function setCookie(res, name, value, maxAge, extra = '') {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`]
  if (extra) parts.push(extra)
  const prev = res.getHeader('Set-Cookie')
  const list = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : []
  list.push(parts.join('; '))
  res.setHeader('Set-Cookie', list)
}

function currentUser(req) {
  const sid = parseCookies(req)[COOKIE_SID]
  if (!sid) return null
  const session = db.sessions[sid]
  if (!session || (session.expiresAt || 0) < Date.now()) return null
  const user = db.users[session.userId]
  if (!user) return null
  return user
}

function publicUser(user) {
  if (!user) return null
  return { id: user.id, username: user.username, globalName: user.globalName || '', displayName: displayNameOf(user), avatarUrl: user.avatarUrl || '' }
}

async function createSession(userId) {
  const sid = crypto.randomBytes(32).toString('hex')
  const now = Date.now()
  db.sessions[sid] = { userId, createdAt: now, expiresAt: now + SESSION_DAYS * 86400 * 1000 }
  await saveDb()
  return sid
}

// --- http helpers -----------------------------------------------------------

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,PUT,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Theme-Token',
  'Cache-Control': 'no-store'
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  res.writeHead(status, { ...CORS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(data) })
  res.end(data)
}

function redirect(res, location) {
  res.writeHead(302, { ...CORS, Location: location })
  res.end()
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('too large')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function tokenOf(req, url) {
  return req.headers['x-theme-token'] || url.searchParams.get('token') || ''
}

function sameToken(a, b) {
  if (!a || !b || a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function canEdit(req, url, user, theme) {
  if (user && theme.ownerId && user.id === theme.ownerId) return true
  if (theme.token && sameToken(tokenOf(req, url), theme.token)) return true
  return false
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
}

// --- discord oauth ----------------------------------------------------------

function avatarUrl(user) {
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=96`
  const idx = Number((BigInt(user.id) >> 22n) % 6n)
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`
}

async function exchangeDiscordCode(code) {
  const body = new URLSearchParams({
    client_id: config.discordClientId,
    client_secret: config.discordClientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri()
  })
  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  })
  if (!tokenRes.ok) throw new Error('token exchange failed (' + tokenRes.status + ')')
  const token = await tokenRes.json()
  const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: 'Bearer ' + token.access_token } })
  if (!meRes.ok) throw new Error('user fetch failed (' + meRes.status + ')')
  const me = await meRes.json()
  if (!me || !me.id) throw new Error('bad discord user')
  return me
}

// --- server -----------------------------------------------------------------

// Short-lived in-memory cache so bursts of requests (site polling, multiple
// tabs, warm lambda instances) coalesce into as few Redis ops as possible.
let dbCacheAt = 0
let dbCacheData = null
const DB_CACHE_MS = USE_REDIS ? 2500 : 300

async function ensureDb() {
  const now = Date.now()
  if (dbCacheData && now - dbCacheAt < DB_CACHE_MS) {
    db = dbCacheData
    return
  }
  db = await loadDb()
  dbCacheData = db
  dbCacheAt = now
}

function invalidateDbCache() {
  dbCacheData = null
}

const origSaveDb = saveDb
saveDb = async function () {
  invalidateDbCache()
  return origSaveDb()
}

async function handler(req, res) {
  await ensureDb()
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const pathname = decodeURIComponent(url.pathname)
  const user = currentUser(req)

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  try {
    // ---- auth routes
    if (pathname === '/api/auth/config' && req.method === 'GET') {
      send(res, 200, { discord: discordEnabled(), loginUrl: '/auth/discord' })
      return
    }

    if (pathname === '/api/me' && req.method === 'GET') {
      send(res, 200, { user: publicUser(user) })
      return
    }

    if (pathname === '/auth/discord' && req.method === 'GET') {
      if (!discordEnabled()) { redirect(res, '/?auth=setup'); return }
      const state = crypto.randomBytes(16).toString('hex')
      setCookie(res, COOKIE_STATE, state, 600)
      const auth = new URL('https://discord.com/oauth2/authorize')
      auth.searchParams.set('client_id', config.discordClientId)
      auth.searchParams.set('response_type', 'code')
      auth.searchParams.set('redirect_uri', redirectUri())
      auth.searchParams.set('scope', 'identify')
      auth.searchParams.set('state', state)
      redirect(res, auth.toString())
      return
    }

    if (pathname === '/auth/discord/callback' && req.method === 'GET') {
      const cookies = parseCookies(req)
      const state = url.searchParams.get('state') || ''
      const code = url.searchParams.get('code') || ''
      const err = url.searchParams.get('error')
      setCookie(res, COOKIE_STATE, '', 0)
      if (err) { redirect(res, '/?auth=cancelled'); return }
      if (!discordEnabled()) { redirect(res, '/?auth=setup'); return }
      if (!state || !cookies[COOKIE_STATE] || state !== cookies[COOKIE_STATE]) { redirect(res, '/?auth=state'); return }
      if (!code) { redirect(res, '/?auth=error'); return }
      try {
        const me = await exchangeDiscordCode(code)
        db.users[me.id] = {
          id: me.id,
          username: me.username,
          globalName: me.global_name || '',
          avatar: me.avatar || '',
          avatarUrl: avatarUrl(me),
          updatedAt: Date.now()
        }
        const sid = await createSession(me.id)
        setCookie(res, COOKIE_SID, sid, SESSION_DAYS * 86400)
        redirect(res, '/?auth=ok')
      } catch (e) {
        redirect(res, '/?auth=error')
      }
      return
    }

    if (pathname === '/auth/logout' && (req.method === 'POST' || req.method === 'GET')) {
      const sid = parseCookies(req)[COOKIE_SID]
      if (sid && db.sessions[sid]) {
        delete db.sessions[sid]
        await saveDb()
      }
      setCookie(res, COOKIE_SID, '', 0)
      if (req.method === 'GET') { redirect(res, '/'); return }
      send(res, 200, { ok: true })
      return
    }

    // ---- health
    if (pathname === '/api/health' && req.method === 'GET') {
      send(res, 200, { ok: true, name: 'fud00-theme-api', themes: db.themes.length, discordAuth: discordEnabled() })
      return
    }

    // ---- themes list / upload
    if (pathname === '/api/themes') {
      if (req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase()
        let list = db.themes.map(summarize)
        if (q) list = list.filter((t) => (t.name + ' ' + t.author + ' ' + t.tags.join(' ') + ' ' + t.id).toLowerCase().includes(q))
        send(res, 200, list)
        return
      }
      if (req.method === 'POST') {
        if (!user) { send(res, 401, { error: 'login with Discord required' }); return }
        const body = JSON.parse(await readBody(req) || '{}')
        const bad = validateTheme(body)
        if (bad) { send(res, 400, { error: bad }); return }
        const id = slugify(body.name)
        const theme = {
          id,
          name: body.name.trim(),
          author: (body.author || '').trim().slice(0, 40) || displayNameOf(user).slice(0, 40),
          tags: Array.isArray(body.tags) ? body.tags.map((t) => t.trim()).filter(Boolean).slice(0, 10) : [],
          light: cleanSide(body.light),
          dark: cleanSide(body.dark),
          createdAt: Date.now(),
          ownerId: user.id
        }
        db.themes.push(theme)
        await saveDb()
        send(res, 201, { theme: publicTheme(theme) })
        return
      }
    }

    // ---- single theme
    const themeMatch = pathname.match(/^\/api\/themes\/([^/]+)$/)
    if (themeMatch) {
      const id = themeMatch[1]
      const idx = db.themes.findIndex((t) => t.id === id)
      if (req.method === 'GET') {
        if (idx < 0) { send(res, 404, { error: 'not found' }); return }
        send(res, 200, publicTheme(db.themes[idx]))
        return
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        if (idx < 0) { send(res, 404, { error: 'not found' }); return }
        const current = db.themes[idx]
        if (!canEdit(req, url, user, current)) { send(res, current.ownerId ? 401 : 403, { error: current.ownerId ? 'login required' : 'wrong edit token' }); return }
        const body = JSON.parse(await readBody(req) || '{}')
        const bad = validateTheme(body)
        if (bad) { send(res, 400, { error: bad }); return }
        const updated = {
          ...current,
          name: body.name.trim(),
          author: (body.author || '').trim().slice(0, 40),
          tags: Array.isArray(body.tags) ? body.tags.map((t) => t.trim()).filter(Boolean).slice(0, 10) : [],
          light: cleanSide(body.light),
          dark: cleanSide(body.dark),
          updatedAt: Date.now()
        }
        db.themes[idx] = updated
        await saveDb()
        send(res, 200, { theme: publicTheme(updated) })
        return
      }
      if (req.method === 'DELETE') {
        if (idx < 0) { send(res, 404, { error: 'not found' }); return }
        const current = db.themes[idx]
        if (!canEdit(req, url, user, current)) { send(res, current.ownerId ? 401 : 403, { error: current.ownerId ? 'login required' : 'wrong edit token' }); return }
        db.themes.splice(idx, 1)
        for (const dev of Object.keys(db.appearances)) {
          if (db.appearances[dev].themeId === id) delete db.appearances[dev]
        }
        await saveDb()
        send(res, 200, { removed: id })
        return
      }
    }

    // ---- apply a theme (website button)
    const applyMatch = pathname.match(/^\/api\/themes\/([^/]+)\/apply$/)
    if (applyMatch && (req.method === 'POST' || req.method === 'PUT')) {
      const id = applyMatch[1]
      if (!db.themes.some((t) => t.id === id)) { send(res, 404, { error: 'unknown theme' }); return }
      const body = JSON.parse(await readBody(req) || '{}')
      const device = typeof body.device === 'string' && DEVICE_RE.test(body.device) ? body.device : 'local'
      const theme = db.themes.find((t) => t.id === id)
      const appearance = { themeId: id, updatedAt: Date.now() }
      db.appearances[device] = appearance
      theme.applies = (theme.applies || 0) + 1
      await saveDb()
      send(res, 200, { device, ...appearance, applies: theme.applies })
      return
    }

    // ---- appearance (app polls here)
    if (pathname === '/api/appearance') {
      if (req.method === 'GET') {
        const device = typeof url.searchParams.get('device') === 'string' && DEVICE_RE.test(url.searchParams.get('device')) ? url.searchParams.get('device') : 'local'
        if (url.searchParams.has('device')) await touchDevice(device)
        send(res, 200, appearanceFor(device))
        return
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = JSON.parse(await readBody(req) || '{}')
        if (typeof body.themeId !== 'string' || !db.themes.some((t) => t.id === body.themeId)) {
          send(res, 400, { error: 'unknown theme' })
          return
        }
        const device = typeof body.device === 'string' && DEVICE_RE.test(body.device) ? body.device : 'local'
        const appearance = { themeId: body.themeId, updatedAt: Date.now() }
        db.appearances[device] = appearance
        await saveDb()
        send(res, 200, { device, ...appearance })
        return
      }
    }

    // ---- devices connected to the app
    if (pathname === '/api/devices' && req.method === 'GET') {
      const now = Date.now()
      const list = Object.entries(db.devices)
        .map(([device, info]) => ({ device, lastSeen: info.lastSeen || 0, online: now - (info.lastSeen || 0) < 15000, appearance: appearanceFor(device) }))
        .sort((a, b) => b.lastSeen - a.lastSeen)
      send(res, 200, list)
      return
    }

    if (pathname.startsWith('/api/')) {
      send(res, 404, { error: 'no such route' })
      return
    }

    // ---- static site
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const file = path.resolve(PUBLIC, rel)
    if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC, 'index.html')) {
      send(res, 403, 'forbidden', 'text/plain; charset=utf-8')
      return
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      send(res, 404, 'not found', 'text/plain; charset=utf-8')
      return
    }
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream')
  } catch (err) {
    send(res, 500, { error: String(err && err.message ? err.message : err) })
  }
}

const server = http.createServer(handler)

export { handler, server, USE_REDIS }

const IS_MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (IS_MAIN) {
  server.listen(PORT, HOST, () => {
    console.log(`fud00 theme site + API: http://${HOST}:${PORT}`)
    console.log(`Storage: ${USE_REDIS ? 'Upstash Redis' : 'local data/db.json'}`)
    console.log(`Discord login: ${discordEnabled() ? 'enabled' : 'NOT configured (edit theme-server/config.json)'}`)
    console.log(`Redirect URI for Discord portal: ${redirectUri()}`)
  })
}
