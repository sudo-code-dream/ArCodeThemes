;(function () {
  if (window.__fud00Bg) return
  window.__fud00Bg = true

  var KEY = 'fud00-volt'
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  function readPref() {
    try { return localStorage.getItem(KEY) !== 'off' } catch (e) { return true }
  }
  function writePref(on) {
    try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch (e) {}
  }

  var enabled = readPref()
  var canvas = null
  var ctx = null
  var dark = true
  var W = 0, H = 0, DPR = 1
  var particles = []
  var bolts = []
  var rafId = 0

  function readScheme() {
    if (!canvas) return
    dark = document.documentElement.dataset.colorScheme !== 'light'
    canvas.style.mixBlendMode = dark ? 'screen' : 'multiply'
  }

  function resize() {
    if (!canvas || !ctx) return
    DPR = Math.min(window.devicePixelRatio || 1, 2)
    W = window.innerWidth || document.documentElement.clientWidth || 1
    H = window.innerHeight || document.documentElement.clientHeight || 1
    canvas.width = Math.max(1, Math.round(W * DPR))
    canvas.height = Math.max(1, Math.round(H * DPR))
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    seed()
  }

  function seed() {
    var target = Math.max(24, Math.min(90, Math.round((W * H) / 26000)))
    particles = []
    for (var i = 0; i < target; i++) particles.push(spawn())
  }

  function spawn() {
    return {
      x: Math.random() * W,
      y: Math.random() * H,
      vx: (Math.random() - 0.5) * 0.28,
      vy: (Math.random() - 0.5) * 0.28,
      r: 0.8 + Math.random() * 1.4,
      next: performance.now() + 300 + Math.random() * 2600
    }
  }

  function makeBolt(x, y, now) {
    var ang = Math.random() * Math.PI * 2
    var len = 50 + Math.random() * 140
    var pts = [{ x: x, y: y }, { x: x + Math.cos(ang) * len, y: y + Math.sin(ang) * len }]
    var jitter = len * 0.22
    for (var d = 0; d < 3; d++) {
      var nextPts = [pts[0]]
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1], b = pts[i]
        var mx = (a.x + b.x) / 2 + (Math.random() - 0.5) * jitter
        var my = (a.y + b.y) / 2 + (Math.random() - 0.5) * jitter
        nextPts.push({ x: mx, y: my }, b)
      }
      pts = nextPts
      jitter *= 0.55
    }
    return { pts: pts, born: now, life: 140 + Math.random() * 220 }
  }

  function frame(now) {
    rafId = 0
    if (!enabled) return
    ctx.clearRect(0, 0, W, H)
    var ink = dark ? '170,215,255' : '40,90,190'

    for (var i = 0; i < particles.length; i++) {
      var p = particles[i]
      p.x += p.vx
      p.y += p.vy
      if (p.x < -20) p.x = W + 20
      if (p.x > W + 20) p.x = -20
      if (p.y < -20) p.y = H + 20
      if (p.y > H + 20) p.y = -20

      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(' + ink + ',0.55)'
      ctx.fill()

      if (now >= p.next) {
        bolts.push(makeBolt(p.x, p.y, now))
        p.next = now + 500 + Math.random() * 2400
      }
    }

    for (var b = bolts.length - 1; b >= 0; b--) {
      var bolt = bolts[b]
      var t = (now - bolt.born) / bolt.life
      if (t >= 1) { bolts.splice(b, 1); continue }
      var alpha = (1 - t) * (0.55 + Math.random() * 0.45)

      ctx.save()
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.shadowBlur = 14
      ctx.shadowColor = 'rgba(' + ink + ',' + (0.8 * alpha) + ')'
      ctx.beginPath()
      ctx.moveTo(bolt.pts[0].x, bolt.pts[0].y)
      for (var k = 1; k < bolt.pts.length; k++) ctx.lineTo(bolt.pts[k].x, bolt.pts[k].y)
      ctx.strokeStyle = 'rgba(' + ink + ',' + alpha + ')'
      ctx.lineWidth = 1.4
      ctx.stroke()
      ctx.shadowBlur = 0
      ctx.lineWidth = 0.6
      ctx.strokeStyle = 'rgba(255,255,255,' + (alpha * (dark ? 0.9 : 0.5)) + ')'
      ctx.stroke()
      ctx.restore()
    }

    rafId = requestAnimationFrame(frame)
  }

  function start() {
    if (!ctx || reduced || !enabled) return
    if (!rafId) rafId = requestAnimationFrame(frame)
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId)
    rafId = 0
  }

  function sync() {
    if (!canvas) return
    canvas.style.opacity = enabled ? '.55' : '0'
    canvas.style.visibility = enabled ? 'visible' : 'hidden'
    if (enabled) start()
    else { stop(); if (ctx) ctx.clearRect(0, 0, W, H) }
    var box = document.querySelector('.fud00-volt-toggle input[type=checkbox]')
    if (box) box.checked = enabled
  }

  function setEnabled(on) {
    enabled = !!on
    writePref(enabled)
    sync()
  }

  window.__fud00BgSet = setEnabled
  window.__fud00BgGet = function () { return enabled }

  // --- canvas setup (skipped entirely when the OS asks for reduced motion) ---
  if (!reduced) {
    canvas = document.createElement('canvas')
    canvas.id = 'fud00-bg'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;opacity:0;visibility:hidden;transition:opacity .35s ease;'
    document.documentElement.appendChild(canvas)
    ctx = canvas.getContext('2d')
    if (!ctx) { canvas.remove(); canvas = null }
  }

  // --- Appearance window toggle --------------------------------------------
  function ensureToggle() {
    var dlg = document.querySelector('dialog.oc-appearance[open]')
    if (!dlg) return
    var controls = dlg.querySelector('.oc-effects-controls')
    if (!controls) return
    var box = controls.querySelector('.fud00-volt-toggle input[type=checkbox]')
    if (box) { box.checked = enabled; return }

    var label = document.createElement('label')
    label.className = 'oc-motion-toggle fud00-volt-toggle'
    label.title = 'Electric background effect'
    var input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = enabled
    var span = document.createElement('span')
    span.textContent = 'Volt effects'
    label.appendChild(input)
    label.appendChild(span)
    input.addEventListener('change', function () { setEnabled(input.checked) })
    controls.appendChild(label)
  }

  var pending = 0
  function scheduleEnsure() {
    if (pending) return
    pending = requestAnimationFrame(function () {
      pending = 0
      ensureToggle()
    })
  }

  if (window.MutationObserver && document.documentElement) {
    new MutationObserver(scheduleEnsure).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open']
    })
  }
  ensureToggle()

  // keep multiple windows in sync
  window.addEventListener('storage', function (e) {
    if (e.key !== KEY) return
    enabled = readPref()
    sync()
  })

  readScheme()
  if (canvas) {
    resize()
    window.addEventListener('resize', resize)
    if (window.MutationObserver) {
      new MutationObserver(readScheme).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-color-scheme']
      })
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop()
      else if (enabled) start()
    })
    sync()
  }
})()
