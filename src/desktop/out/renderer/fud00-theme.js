;(function () {
  if (window.__fud00Theme) return
  window.__fud00Theme = true

  // Local fud00 theme API. Change here if you run the server elsewhere.
  var API = 'http://127.0.0.1:6767'
  var PREFIX = 'fud00:'
  // 10s keeps Upstash free-tier command usage low; Apply shows up within 10s.
  var POLL_MS = 10000
  var DEVICE_KEY = 'fud00-device'

  function getDevice() {
    try {
      var d = localStorage.getItem(DEVICE_KEY)
      if (d && /^[a-zA-Z0-9._-]{2,64}$/.test(d)) return d
      d = 'app-' + Math.random().toString(36).slice(2, 10)
      localStorage.setItem(DEVICE_KEY, d)
      return d
    } catch (e) {
      return 'local'
    }
  }
  var DEVICE = getDevice()

  var store = null
  var registered = {}
  var lastId = ''
  var busy = false

  function findStore() {
    return window.__ocThemeStore || null
  }

  function waitForStore(cb) {
    var tries = 0
    var timer = setInterval(function () {
      var s = findStore()
      if (s) { clearInterval(timer); cb(s); return }
      if (++tries > 400) clearInterval(timer)
    }, 100)
  }

  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) return null
      return res.json()
    })
  }

  function apply(state) {
    var themeId = state.themeId
    if (typeof themeId !== 'string' || !themeId) return Promise.resolve()
    if (themeId === lastId) return Promise.resolve()

    return getJson(API + '/api/themes/' + encodeURIComponent(themeId)).then(function (theme) {
      if (!theme || !theme.light || !theme.dark) {
        // Built-in theme id (not from the library): apply the id as-is.
        store.setTheme(themeId)
        lastId = themeId
        return
      }

      var fullId = PREFIX + theme.id
      var full = { $schema: '/desktop-theme.json', id: fullId, name: theme.name, light: theme.light, dark: theme.dark }
      if (registered[fullId]) {
        try { registered[fullId]() } catch (e) {}
      }
      registered[fullId] = store.registerTheme(full)

      return new Promise(function (resolve) {
        setTimeout(function () {
          try {
            store.setTheme(fullId)
            lastId = themeId
          } catch (e) {}
          resolve()
        }, 40)
      })
    })
  }

  function poll() {
    if (busy || !store) return
    busy = true
    getJson(API + '/api/appearance?device=' + encodeURIComponent(DEVICE))
      .then(function (state) {
        if (!state) return
        return apply(state)
      })
      .catch(function () {})
      .then(function () { busy = false })
  }

  waitForStore(function (s) {
    store = s
    poll()
    setInterval(poll, POLL_MS)
  })

  window.__fud00ThemeApi = {
    api: API,
    device: DEVICE,
    refresh: function () { lastId = ''; poll() },
    current: function () { return lastId }
  }
})()
