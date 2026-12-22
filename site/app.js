'use strict'

/* ---------- 記録 ---------- */

const $ = (selector) => document.querySelector(selector)
const startedAt = performance.now()
const logEl = $('#log')

const log = (message, kind = 'info') => {
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(2).padStart(7)
  const line = `${seconds}  ${message}`
  const div = document.createElement('div')
  div.className = kind
  div.textContent = line
  logEl.append(div)
  logEl.scrollTop = logEl.scrollHeight
  console.log(line)
}

/** 今がユーザー操作の中（音を鳴らしてよい）か */
const gesture = () => {
  if (!navigator.userActivation) return '操作=不明'
  return navigator.userActivation.isActive ? '操作=中' : '操作=外'
}

const errorText = (error) => (error && error.name ? `${error.name}: ${error.message}` : String(error))

/* ---------- 試験音（WAV をその場で作る） ---------- */

const SAMPLE_RATE = 44100

/** 区間ごとの音を足し合わせて、モノラルの WAV を作る */
const makeWav = (seconds, parts) => {
  const length = Math.round(seconds * SAMPLE_RATE)
  const samples = new Float32Array(length)
  for (const part of parts) {
    const from = Math.round(part.at * SAMPLE_RATE)
    const count = Math.round(part.length * SAMPLE_RATE)
    const fade = Math.min(Math.round(0.005 * SAMPLE_RATE), Math.floor(count / 2))
    for (let i = 0; i < count && from + i < length; i++) {
      const envelope = Math.min(1, i / fade, (count - i) / fade)
      let value = 0
      for (const freq of part.freqs) value += Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE)
      samples[from + i] += (value / part.freqs.length) * part.gain * envelope
    }
  }

  const buffer = new ArrayBuffer(44 + length * 2)
  const view = new DataView(buffer)
  const text = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, length * 2, true)
  for (let i = 0; i < length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, value * 0x7fff, true)
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }))
}

/** 頭に高い「ピッ」、間に「ポッ」を5回、最後に低い「ブッ」 */
const toneParts = (gain) => [
  { at: 0, length: 0.15, freqs: [1760], gain },
  ...[0.4, 0.9, 1.4, 1.9, 2.4].map((at) => ({ at, length: 0.12, freqs: [660], gain })),
  { at: 2.75, length: 0.2, freqs: [330], gain },
]

const TEST_SOURCES = {
  tone: makeWav(3, toneParts(0.5)),
  // 和音を最大近くで鳴らし続ける。経路のどこかで音量が上がったり、処理が詰まったりすると割れて聞こえる
  loud: makeWav(4, [
    ...toneParts(0.98),
    { at: 0.6, length: 1.7, freqs: [220, 277.18, 329.63], gain: 0.98 },
  ]),
}

/* ---------- AudioContext ---------- */

const AudioContextClass = window.AudioContext || window.webkitAudioContext
let ctx = null
let ctxSerial = 0

const createCtx = () => {
  if (!AudioContextClass) {
    log('このブラウザには AudioContext がありません', 'err')
    return null
  }
  ctx = new AudioContextClass()
  ctxSerial += 1
  const serial = ctxSerial
  const created = ctx
  created.onstatechange = () => log(`[ctx#${serial}] statechange → ${created.state}`)
  log(`[ctx#${serial}] 作成 state=${created.state} rate=${created.sampleRate} ${gesture()}`)
  return created
}

const getCtx = () => ctx || createCtx()

const resumeCtx = async (label) => {
  const c = getCtx()
  if (!c) return
  log(`[ctx#${ctxSerial}] resume() ${label} state=${c.state} ${gesture()}`)
  try {
    await c.resume()
    log(`[ctx#${ctxSerial}] resume 成功 ${label} → ${c.state}`, 'ok')
  } catch (error) {
    log(`[ctx#${ctxSerial}] resume 失敗 ${label} ${errorText(error)} state=${c.state}`, 'err')
  }
}

/** 1秒待って、AudioContext の時刻が進んだかを記録する */
const checkClock = (label) => {
  if (!ctx) return
  const c = ctx
  const before = c.currentTime
  setTimeout(() => {
    const moved = c.currentTime - before
    const kind = c.state === 'running' && moved < 0.5 ? 'err' : 'ok'
    log(`時刻の確認 ${label}: state=${c.state} ${before.toFixed(2)} → ${c.currentTime.toFixed(2)}`, kind)
  }, 1000)
}

const beep = async () => {
  const c = getCtx()
  if (!c) return
  const resumed = resumeCtx('（ピー）')
  const osc = c.createOscillator()
  const gain = c.createGain()
  gain.gain.value = 0.2
  osc.frequency.value = 880
  osc.connect(gain).connect(c.destination)
  osc.start()
  osc.stop(c.currentTime + 0.5)
  await resumed
  checkClock('ピー')
}

/* 状態の表示（時刻が進んでいるかを見張る） */
let lastClock = { time: -1, at: 0 }
setInterval(() => {
  if (!ctx) return
  $('#ctx-state').textContent = `${ctx.state}（ctx#${ctxSerial}）`
  $('#ctx-time').textContent = ctx.currentTime.toFixed(2)
  const now = performance.now()
  if (ctx.currentTime !== lastClock.time) lastClock = { time: ctx.currentTime, at: now }
  const verdict = $('#ctx-verdict')
  if (ctx.state !== 'running') {
    verdict.textContent = '止まっている（resume が要る）'
    verdict.className = ''
  } else if (now - lastClock.at > 1000) {
    verdict.textContent = 'running なのに時刻が進まない'
    verdict.className = 'verdict-err'
  } else {
    verdict.textContent = '動いている'
    verdict.className = 'verdict-ok'
  }
}, 200)

$('#ctx-create').addEventListener('click', () => {
  if (ctx) log(`[ctx#${ctxSerial}] すでにあります。作り直すなら「作り直す」`, 'warn')
  else createCtx()
})
$('#ctx-resume').addEventListener('click', async () => {
  await resumeCtx('（ボタン）')
  checkClock('resume')
})
$('#ctx-suspend').addEventListener('click', async () => {
  if (!ctx) return
  try {
    await ctx.suspend()
    log(`[ctx#${ctxSerial}] suspend 成功 → ${ctx.state}`, 'ok')
  } catch (error) {
    log(`[ctx#${ctxSerial}] suspend 失敗 ${errorText(error)}`, 'err')
  }
})
$('#ctx-recreate').addEventListener('click', async () => {
  stopAll()
  if (ctx) {
    const old = ctx
    const oldSerial = ctxSerial
    ctx = null
    graphElement = null
    try {
      await old.close()
      log(`[ctx#${oldSerial}] 閉じた`)
    } catch (error) {
      log(`[ctx#${oldSerial}] 閉じられなかった ${errorText(error)}`, 'warn')
    }
  }
  createCtx()
  await resumeCtx('（作り直し）')
  checkClock('作り直し')
})
$('#ctx-beep').addEventListener('click', () => void beep())

if (navigator.audioSession) {
  $('#session-box').hidden = false
  $('#session-type').value = navigator.audioSession.type
  $('#session-type').addEventListener('change', (event) => {
    navigator.audioSession.type = event.target.value
    log(`audioSession.type = ${navigator.audioSession.type}`)
  })
}

/* ---------- <audio> の様子を記録する ---------- */

const WATCHED_EVENTS = ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled', 'seeked', 'error']

const watchElement = (el, label) => {
  for (const type of WATCHED_EVENTS) {
    el.addEventListener(type, () => {
      const detail = type === 'error' && el.error ? ` code=${el.error.code} ${el.error.message || ''}` : ''
      log(`${label} ${type} t=${el.currentTime.toFixed(2)} ready=${el.readyState}${detail}`, type === 'error' ? 'err' : 'info')
    })
  }
  return el
}

const playElement = async (el, label) => {
  try {
    await el.play()
    log(`${label} play() 成功`, 'ok')
    return true
  } catch (error) {
    log(`${label} play() 失敗 ${errorText(error)} ${gesture()}`, 'err')
    return false
  }
}

/* ---------- 3. 比べ ---------- */

let directElement = null
let graphElement = null
let graphGain = null
const bufferCache = new Map()
const bufferSources = new Set()
let bufferGain = null

const volume = () => Number($('#volume').value)
const rate = () => Number($('#rate').value)
const reuse = () => $('#reuse').checked

const currentSource = () => {
  const kind = document.querySelector('input[name="src"]:checked').value
  if (kind === 'file') {
    const file = $('#src-file').files[0]
    if (!file) throw new Error('ファイルを選んでください')
    if (!currentSource.fileUrl || currentSource.file !== file) {
      if (currentSource.fileUrl) URL.revokeObjectURL(currentSource.fileUrl)
      currentSource.file = file
      currentSource.fileUrl = URL.createObjectURL(file)
    }
    return { url: currentSource.fileUrl, name: file.name }
  }
  if (kind === 'url') {
    const url = $('#src-url').value.trim()
    if (!url) throw new Error('URL を入れてください')
    return { url, name: url }
  }
  return { url: TEST_SOURCES[kind], name: kind === 'tone' ? '試験音' : '試験音（大きめ）' }
}

/** 先頭へ戻し、戻り終わるのを待つ（seeked が来ないときは 1 秒で諦める） */
const seekToStart = (el, label) =>
  new Promise((resolve) => {
    if (el.currentTime === 0) {
      resolve()
      return
    }
    const startedAt = performance.now()
    const done = () => {
      clearTimeout(timer)
      el.removeEventListener('seeked', done)
      log(`${label} 戻り終わるまで ${Math.round(performance.now() - startedAt)}ms`)
      resolve()
    }
    const timer = setTimeout(done, 1000)
    el.addEventListener('seeked', done)
    el.currentTime = 0
  })

/** 鳴らす音を要素に設定する。同じ音を使い回すときは、選んだ戻し方で先頭から鳴らせるようにする */
const setSource = async (el, source, label) => {
  if (el.dataset.src !== source.url) {
    el.dataset.src = source.url
    el.src = source.url
    return
  }
  const rewind = $('#rewind').value
  log(`${label} 使い回し：${$('#rewind').selectedOptions[0].textContent}`)
  if (rewind === 'src') {
    el.removeAttribute('src')
    el.load()
    el.src = source.url
  } else if (rewind === 'load') {
    el.load()
  } else if (rewind === 'seeked') {
    await seekToStart(el, label)
  } else {
    el.currentTime = 0
  }
}

const stopAll = () => {
  for (const el of [directElement, graphElement]) {
    if (el) el.pause()
  }
  for (const node of bufferSources) {
    try {
      node.stop()
    } catch {
      // 止まっていれば何もしない
    }
  }
  bufferSources.clear()
}

const playDirect = async () => {
  const source = currentSource()
  stopAll()
  if (!directElement || !reuse()) {
    directElement = watchElement(new Audio(), '①')
    directElement.preload = 'auto'
  }
  await setSource(directElement, source, '①')
  directElement.volume = volume()
  directElement.playbackRate = rate()
  log(`① ${source.name} を鳴らす（volume=${volume()} rate=${rate()}） ${gesture()}`)
  await playElement(directElement, '①')
}

const playGraph = async () => {
  const source = currentSource()
  stopAll()
  const c = getCtx()
  if (!c) return
  if (!graphElement || !reuse()) {
    graphElement = watchElement(new Audio(), '②')
    graphElement.preload = 'auto'
    // 別のサイトの音は、CORS で読み込まないと Web Audio に通したときに無音になる
    graphElement.crossOrigin = 'anonymous'
    const node = c.createMediaElementSource(graphElement)
    graphGain = c.createGain()
    node.connect(graphGain).connect(c.destination)
  }
  await setSource(graphElement, source, '②')
  graphElement.volume = 1
  graphElement.playbackRate = rate()
  graphGain.gain.value = volume()
  log(`② ${source.name} を鳴らす（gain=${volume()} rate=${rate()}） ${gesture()}`)
  const resumed = resumeCtx('（②）')
  await playElement(graphElement, '②')
  await resumed
}

const loadBuffer = async (source) => {
  if (bufferCache.has(source.url)) return bufferCache.get(source.url)
  const response = await fetch(source.url)
  if (!response.ok) throw new Error(`読み込めませんでした（HTTP ${response.status}）`)
  const data = await response.arrayBuffer()
  const buffer = await getCtx().decodeAudioData(data)
  bufferCache.set(source.url, buffer)
  log(`③ ${source.name} を読み込んだ（${buffer.duration.toFixed(2)} 秒・${buffer.sampleRate} Hz）`)
  return buffer
}

const playBuffer = async () => {
  const source = currentSource()
  stopAll()
  const c = getCtx()
  if (!c) return
  log(`③ ${source.name} を鳴らす（gain=${volume()} rate=${rate()}） ${gesture()}`)
  const resumed = resumeCtx('（③）')
  let buffer
  try {
    buffer = await loadBuffer(source)
  } catch (error) {
    log(`③ 読み込み失敗 ${errorText(error)}（別のサイトなら CORS を確かめる）`, 'err')
    return
  }
  await resumed
  if (!bufferGain || bufferGain.context !== c) {
    bufferGain = c.createGain()
    bufferGain.connect(c.destination)
  }
  bufferGain.gain.value = volume()
  const node = c.createBufferSource()
  node.buffer = buffer
  node.playbackRate.value = rate()
  node.connect(bufferGain)
  node.onended = () => {
    bufferSources.delete(node)
    log('③ ended')
  }
  bufferSources.add(node)
  node.start()
  log(`③ start() state=${c.state}`, c.state === 'running' ? 'ok' : 'warn')
}

const guard = (fn) => () =>
  fn().catch((error) => {
    log(errorText(error), 'err')
  })

$('#play-direct').addEventListener('click', guard(playDirect))
$('#play-graph').addEventListener('click', guard(playGraph))
$('#play-buffer').addEventListener('click', guard(playBuffer))
$('#stop').addEventListener('click', () => {
  stopAll()
  if (bgmElement) bgmElement.pause()
  log('止めた')
})
$('#volume').addEventListener('input', () => {
  const value = volume()
  $('#volume-value').textContent = value.toFixed(2)
  if (directElement) directElement.volume = value
  if (graphGain) graphGain.gain.value = value
  if (bufferGain) bufferGain.gain.value = value
})
$('#src-file').addEventListener('change', () => {
  document.querySelector('input[name="src"][value="file"]').checked = true
})
$('#src-url').addEventListener('input', () => {
  document.querySelector('input[name="src"][value="url"]').checked = true
})

/* ---------- 1. 最初のタップ ---------- */

const SETTINGS_KEY = 'audio-lab.first-tap'
const DEFAULT_SETTINGS = {
  events: ['touchend', 'click'],
  actions: ['resume', 'play'],
  unlockCount: 16,
  delayMs: 1500,
  ctxOnLoad: true,
}

const loadSettings = () => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

const settings = loadSettings()
document.querySelectorAll('input[name="ev"]').forEach((input) => {
  input.checked = settings.events.includes(input.value)
})
document.querySelectorAll('input[name="act"]').forEach((input) => {
  input.checked = settings.actions.includes(input.value)
})
$('#unlock-count').value = settings.unlockCount
$('#delay-ms').value = settings.delayMs
$('#ctx-on-load').checked = settings.ctxOnLoad

$('#preset-app').addEventListener('click', () => {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      events: ['touchstart', 'pointerdown', 'click'],
      actions: ['resume', 'unlock', 'bgm'],
      unlockCount: 16,
      delayMs: DEFAULT_SETTINGS.delayMs,
      ctxOnLoad: true,
    })
  )
  location.reload()
})

$('#save-reload').addEventListener('click', () => {
  const checked = (name) => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value)
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      events: checked('ev'),
      actions: checked('act'),
      unlockCount: Number($('#unlock-count').value) || 16,
      delayMs: Number($('#delay-ms').value) || 0,
      ctxOnLoad: $('#ctx-on-load').checked,
    })
  )
  location.reload()
})

let tapElement = null
let bgmElement = null
let unlockElements = []
let tapCount = 0

const tapTestElement = () => {
  if (!tapElement) {
    tapElement = watchElement(new Audio(TEST_SOURCES.tone), '[タップ]')
    tapElement.preload = 'auto'
  }
  return tapElement
}

const unlockMany = async (label) => {
  if (unlockElements.length === 0) {
    unlockElements = Array.from({ length: settings.unlockCount }, () => {
      const el = new Audio(TEST_SOURCES.tone)
      el.muted = true
      return el
    })
  }
  const results = await Promise.allSettled(
    unlockElements.map((el) =>
      el.play().then(() => {
        el.pause()
        el.currentTime = 0
      })
    )
  )
  const failed = results.filter((r) => r.status === 'rejected')
  const kind = failed.length === 0 ? 'ok' : 'err'
  const first = failed[0] ? ` 最初の失敗：${errorText(failed[0].reason)}` : ''
  log(`${label} 消音の <audio> ${results.length} 個：成功 ${results.length - failed.length}・失敗 ${failed.length}${first}`, kind)
}

const onPadEvent = (event) => {
  if (event.type === 'click') {
    tapCount += 1
    $('#tap-count').textContent = `（${tapCount}回目）`
  }
  const armed = settings.events.includes(event.type)
  log(`[タップ] ${event.type}${armed ? '' : '（何もしない）'} ${gesture()}`)
  if (!armed) return
  const label = `[タップ ${event.type}]`

  // 操作の中で呼ぶものは、await を挟まずに続けて呼ぶ
  if (settings.actions.includes('resume')) {
    void resumeCtx(label).then(() => checkClock(label))
  }
  if (settings.actions.includes('play')) {
    const el = tapTestElement()
    el.currentTime = 0
    void playElement(el, `${label} 試験音`)
  }
  if (settings.actions.includes('unlock')) {
    void unlockMany(label)
  }
  if (settings.actions.includes('bgm') && (!bgmElement || bgmElement.paused)) {
    if (!bgmElement) {
      bgmElement = watchElement(new Audio(TEST_SOURCES.tone), '[BGM]')
      bgmElement.loop = true
      bgmElement.volume = 0.3
    }
    void playElement(bgmElement, `${label} BGM`)
  }
  if (settings.actions.includes('delayed')) {
    setTimeout(() => {
      const el = tapTestElement()
      el.currentTime = 0
      void playElement(el, `${label} ${settings.delayMs}ms あと`)
    }, settings.delayMs)
  }
}

for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click']) {
  $('#tap-pad').addEventListener(type, onPadEvent)
}

/* ---------- 環境・記録のボタン ---------- */

const showEnv = () => {
  const rows = [
    ['ブラウザ', navigator.userAgent],
    ['AudioContext', window.AudioContext ? 'あり' : window.webkitAudioContext ? 'webkitAudioContext だけ' : 'なし'],
    ['userActivation', navigator.userActivation ? 'あり' : 'なし（操作の中か外かは分からない）'],
    ['audioSession', navigator.audioSession ? `あり（type=${navigator.audioSession.type}）` : 'なし'],
    ['画面', `${screen.width}×${screen.height}・devicePixelRatio=${devicePixelRatio}`],
  ]
  const list = $('#env-list')
  for (const [name, value] of rows) {
    const dt = document.createElement('dt')
    dt.textContent = name
    const dd = document.createElement('dd')
    dd.textContent = value
    list.append(dt, dd)
  }
}

$('#log-copy').addEventListener('click', async () => {
  const text = `${navigator.userAgent}\n${logEl.innerText}`
  try {
    await navigator.clipboard.writeText(text)
    log('記録をコピーした', 'ok')
  } catch {
    const range = document.createRange()
    range.selectNodeContents(logEl)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    log('コピーできなかったので選択した。長押しでコピーしてください', 'warn')
  }
})
$('#log-clear').addEventListener('click', () => {
  logEl.textContent = ''
})

window.addEventListener('error', (event) => log(`エラー ${event.message}`, 'err'))
window.addEventListener('unhandledrejection', (event) => log(`処理されなかった失敗 ${errorText(event.reason)}`, 'err'))
document.addEventListener('visibilitychange', () => log(`表示 ${document.visibilityState}`))

showEnv()
log(`開いた。最初のタップの設定：イベント=${settings.events.join(',') || 'なし'} やること=${settings.actions.join(',') || 'なし'}`)
if (settings.ctxOnLoad) createCtx()
