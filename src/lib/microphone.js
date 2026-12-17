;(function localRehearsalAudio() {
  'use strict'
  let session = null
  const closeTracks = (stream) => stream?.getTracks().forEach((track) => track.stop())
  const live = (s) => !!s && s === session && !s.closed && !!s.stream
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // Never fall back to network recognition or request a language-pack install.
  async function localRecognizer() {
    const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition
    try {
      if (typeof Recognizer?.available !== 'function' || !('processLocally' in Recognizer.prototype))
        return null
      const status = await Recognizer.available({ langs: ['zh-CN'], processLocally: true })
      return status === 'available' ? Recognizer : null
    } catch {
      return null
    }
  }

  function stopSpeech(s, abort = false) {
    if (!s.speech) return
    const { engine, done } = s.speech
    try {
      abort ? engine.abort() : engine.stop()
    } catch {}
    if (abort) done()
    else
      setTimeout(() => {
        if (s.speech?.engine === engine) stopSpeech(s, true)
      }, 650)
  }

  function listen(s, row) {
    if (!live(s) || !s.Recognizer || s.paused || row !== s.row) return
    if (s.speech) {
      // Rapid pause/resume or page changes should queue just one restart.
      if (!s.speech.pending) {
        s.speech.pending = true
        s.speech.ended.then(() => {
          if (s.row) listen(s, s.row)
        })
      }
      return
    }
    try {
      const engine = new s.Recognizer()
      engine.lang = 'zh-CN'
      engine.processLocally = true
      if (engine.processLocally !== true) throw new Error()
      engine.continuous = true
      engine.interimResults = true
      let resolve
      const ended = new Promise((r) => {
        resolve = r
      })
      const part = row.words.push('') - 1
      const done = () => {
        if (s.speech?.engine !== engine) return
        engine.onresult = engine.onend = engine.onerror = null
        s.speech = null
        resolve()
      }
      s.speech = { engine, done, ended }
      engine.onresult = (e) => {
        if (s === session) row.words[part] = Array.from(e.results, (r) => r[0].transcript).join('')
      }
      engine.onend = done
      engine.onerror = (e) => {
        if (!['aborted', 'no-speech'].includes(e.error)) {
          s.Recognizer = null
          if (!s.warning) s.warning = '设备转写中断，可回放录音并手动补充。'
        }
        done()
      }
      engine.start(s.stream.getAudioTracks()[0])
    } catch {
      s.Recognizer = null
      stopSpeech(s, true)
    }
  }

  function endPage(s) {
    const row = s.row
    s.row = null
    stopSpeech(s)
    if (row && row.recorder.state !== 'inactive') {
      try {
        row.recorder.stop()
      } catch {
        row.resolve()
      }
    }
  }

  function closeSession(s, message = '') {
    if (s.closed) return
    s.closed = true
    if (message) s.warning = message
    endPage(s)
    closeTracks(s.stream)
    s.stream = null
  }

  function clear() {
    const s = session
    if (!s) return
    session = null
    closeSession(s)
    stopSpeech(s, true)
    for (const row of s.rows) {
      if (row.url) URL.revokeObjectURL(row.url)
      row.chunks.length = row.words.length = 0
      row.resolve()
    }
    s.rows.length = 0
  }

  async function open() {
    clear()
    const s = (session = { rows: [], paused: false, closed: false, warning: '' })
    const interrupted = () => closeSession(s, '麦克风连接中断，已停止录音。你可以继续计时。')
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error()
      const recognition = Promise.race([localRecognizer(), wait(500).then(() => null)])
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (s !== session || s.closed) {
        closeTracks(stream)
        throw new Error()
      }
      s.stream = stream
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState !== 'live') throw new Error()
      track.addEventListener('ended', interrupted, { once: true })
      s.Recognizer = await recognition
      if (!live(s)) throw new Error()
    } catch (e) {
      if (s !== session || s.closed) throw new Error(s.warning || '已取消录音。')
      const reason =
        {
          NotAllowedError: '未获麦克风权限，可以改用仅计时。',
          NotFoundError: '未找到麦克风，可以改用仅计时。',
          NotReadableError: '无法读取麦克风，请关闭占用它的应用后重试。',
        }[e.name] || '当前环境无法录音，请在允许录音的浏览器中打开，或选择仅计时。'
      closeSession(s, reason)
      throw new Error(reason)
    }
  }

  function begin(i) {
    const s = session
    if (!live(s)) return
    endPage(s)
    try {
      const track = s.stream.getAudioTracks()[0]
      s.paused = false
      track.enabled = true
      const recorder = new MediaRecorder(s.stream)
      const row = { i, recorder, chunks: [], words: [] }
      row.ready = new Promise((r) => {
        row.resolve = r
      })
      recorder.ondataavailable = (e) => {
        if (s === session && e.data.size) row.chunks.push(e.data)
      }
      recorder.onstop = () => {
        row.resolve()
        if (row === s.row) closeSession(s, '录音意外中断，已保留录到的片段。')
      }
      recorder.onerror = () => closeSession(s, '录音失败，已停止使用麦克风。')
      recorder.start()
      s.rows.push(row)
      s.row = row
      listen(s, row)
    } catch {
      closeSession(s, '无法启动本页录音，你可以继续计时。')
    }
  }

  function pause(paused) {
    const s = session
    if (!live(s) || !s.row || s.paused === paused) return
    s.paused = paused
    try {
      s.stream.getAudioTracks()[0].enabled = !paused
      if (paused) {
        stopSpeech(s)
        s.row.recorder.pause()
      } else {
        s.row.recorder.resume()
        listen(s, s.row)
      }
    } catch {
      closeSession(s, '录音状态异常，已停止录音。')
    }
  }

  async function finish() {
    const s = session
    if (!s) return []
    closeSession(s)
    await Promise.race([Promise.all([s.speech?.ended, ...s.rows.map((r) => r.ready)]), wait(2500)])
    if (s !== session) return []
    return s.rows.map((row) => {
      if (!row.blob) {
        row.blob = new Blob(row.chunks, { type: row.chunks[0]?.type || row.recorder.mimeType })
        row.chunks.length = 0
        row.url = row.blob.size ? URL.createObjectURL(row.blob) : ''
        if (!row.url && !s.warning) s.warning = '有页面录音过短，未能保存声音。'
      }
      return { i: row.i, url: row.url, blob: row.blob, text: row.words.join('').trim() }
    })
  }

  function discard(i) {
    const s = session
    if (!s?.closed) return
    for (const row of s.rows.filter((r) => r.i === i)) {
      if (row.url) URL.revokeObjectURL(row.url)
      row.chunks.length = row.words.length = 0
      row.url = ''
      row.blob = null
      row.recorder.ondataavailable = row.recorder.onstop = row.recorder.onerror = null
    }
    s.rows = s.rows.filter((r) => r.i !== i)
  }
  window.addEventListener('pagehide', clear)
  window.trialMic = Object.freeze({
    open,
    begin,
    pause,
    finish,
    clear,
    discard,
    get active() {
      return live(session)
    },
    get warning() {
      return session?.warning || ''
    },
    get localSTT() {
      return !!session?.Recognizer
    },
  })
})()
