;(function localRehearsalAudio() {
  'use strict'
  let session = null
  const closeTracks = (stream) => stream?.getTracks().forEach((track) => track.stop())
  const live = (s) => !!s && s === session && !s.closed && !!s.stream
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // Share the recorder's stream. Web Audio resamples to 16 kHz and mixes
  // to mono. Like the Anna SDK's CSP fallback, this needs no blob worklet.
  async function preparePcm(s, capture) {
    const Context = window.AudioContext || window.webkitAudioContext
    const ctx = (s.context = new Context({ sampleRate: 16000 }))
    if (ctx.state === 'suspended') await Promise.race([ctx.resume(), wait(2000)])
    if (!live(s) || ctx.state !== 'running' || ctx.sampleRate !== 16000 || !ctx.createScriptProcessor)
      throw new Error()
    s.source = ctx.createMediaStreamSource(s.stream)
    s.capture = capture
  }

  function detachPcm(s) {
    if (!s.node) return
    s.node.onaudioprocess = null
    s.node.disconnect()
    s.source.disconnect()
    s.node = null
  }

  function stopPcm(s) {
    if (!s) return
    s.capture = null
    detachPcm(s)
    s.source = null
    if (s.context) {
      s.context.onstatechange = null
      void s.context.close().catch(() => {})
      s.context = null
    }
  }

  function interruptPcm(s) {
    if (!live(s) || !s.capture) return
    const { onInterrupt } = s.capture
    stopPcm(s)
    s.warning = '实时转写已中断，本机仍在录音。'
    onInterrupt()
  }

  function attachPcm(s) {
    if (!s.capture) return
    try {
      const ctx = s.context
      if (ctx.state !== 'running') throw new Error()
      const track = s.stream.getAudioTracks()[0]
      // A fresh node at every boundary prevents queued frames from a prior
      // page or a pause from being attributed to the next recording span.
      const node = (s.node = ctx.createScriptProcessor(2048, 1, 1))
      node.onaudioprocess = (event) => {
        event.outputBuffer.getChannelData(0).fill(0)
        if (
          !live(s) ||
          node !== s.node ||
          s.paused ||
          !s.row ||
          !track.enabled ||
          track.muted ||
          track.readyState !== 'live'
        )
          return
        const samples = event.inputBuffer.getChannelData(0)
        const frame = new Int16Array(samples.length)
        for (let i = 0; i < samples.length; i++)
          frame[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)))
        try {
          s.capture.pcm(frame)
        } catch {
          interruptPcm(s)
        }
      }
      ctx.onstatechange = () => {
        if (ctx.state !== 'running' && !s.paused) interruptPcm(s)
      }
      s.source.connect(node)
      node.connect(ctx.destination) // Only the silent output buffer reaches the speakers.
    } catch {
      interruptPcm(s)
    }
  }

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
    detachPcm(s)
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
    const notify = message && s.opened ? s.capture?.onInterrupt : null
    s.closed = true
    if (message) s.warning = message
    endPage(s)
    stopPcm(s)
    closeTracks(s.stream)
    s.stream = null
    notify?.()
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

  async function open(capture) {
    clear()
    const s = (session = { rows: [], paused: false, closed: false, warning: '' })
    const interrupted = () => closeSession(s, '麦克风连接中断，已停止录音。你可以继续计时。')
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error()
      const recognition = capture ? null : Promise.race([localRecognizer(), wait(500).then(() => null)])
      const audio = capture ? { sampleRate: { ideal: 16000 }, channelCount: { ideal: 1 } } : true
      const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false })
      if (s !== session || s.closed) {
        closeTracks(stream)
        throw new Error()
      }
      s.stream = stream
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState !== 'live') throw new Error()
      track.addEventListener('ended', interrupted, { once: true })
      if (capture) {
        track.enabled = false
        await preparePcm(s, capture)
      } else s.Recognizer = await recognition
      if (!live(s)) throw new Error()
      s.opened = true
    } catch (e) {
      if (s !== session || s.closed) throw new Error(s.warning || '已取消录音。')
      const reason =
        {
          NotAllowedError: '未获麦克风权限，可以改用仅计时。',
          NotFoundError: '未找到麦克风，可以改用仅计时。',
          NotReadableError: '无法读取麦克风，请关闭占用它的应用后重试。',
        }[e.name] ||
        (capture && s.stream
          ? '当前设备无法采集实时语音，可改用录音试讲或仅计时。'
          : '当前环境无法录音，请在允许录音的浏览器中打开，或选择仅计时。')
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
      attachPcm(s)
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
        detachPcm(s)
        stopSpeech(s)
        s.row.recorder.pause()
      } else {
        s.row.recorder.resume()
        attachPcm(s)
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
    stopPcm: () => stopPcm(session),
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
