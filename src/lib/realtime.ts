export type Usage = {
  total_asr_seconds?: number | null
  total_tts_characters?: number | null
  duration?: number | null
  reason?: string | null
}

export type VoiceSession = {
  sendAudio(data: Int16Array): number | void
  flushAudio(): void
  end(): Promise<Usage>
  on(event: string, cb: (payload: any) => void): unknown
  ended?: boolean
  usage?: Usage | null
}

const rate = 16000
const interrupted = '实时转写中断，可继续录音，回听后补充原话。'
const incomplete = '部分原话未能转写，请回听本页录音并核对。'
const quota = '实时转写额度不足，可继续本机录音。'
const limitReached = '已到本轮转写时限，后续只在本机录音。'

type Page = { final: string; partial: string }
type Channel = {
  session: VoiceSession
  page: Page
  dirty: boolean
  done: boolean
  outstanding: number
  ack?: () => void
  flushed?: Promise<void>
  unsubscribe: (() => void)[]
}

// An SDK call may outlive the dialog. Stop waiting immediately on cancellation,
// but do not abandon a late session handle without closing it.
function bounded<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      cleanup()
      reject(new Error('实时转写已停止。'))
    }
    const timer = setTimeout(stop, ms)
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
    }
    signal?.addEventListener('abort', stop, { once: true })
    work.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error) => {
        cleanup()
        reject(error)
      },
    )
    if (signal?.aborted) stop()
  })
}

export class LiveTranscription {
  private readonly capacity: number
  private readonly pages = new Map<number, Page>()
  private readonly stopped = new AbortController()
  private readonly cancelled = new AbortController()
  private index = -1
  private paused = false
  private running = false
  private sent = 0
  private recognized = 0
  private note = ''
  private channel?: Channel
  private closing = Promise.resolve()
  private connecting = false
  private queue: Int16Array[] = []
  private buffered = 0

  constructor(
    private readonly open: () => Promise<VoiceSession>,
    limitSeconds: number,
    private readonly onChange: () => void,
  ) {
    this.capacity = Number.isFinite(limitSeconds) ? Math.floor(limitSeconds * rate) : 0
  }

  get active() {
    return this.running
  }
  get sentSeconds() {
    return this.sent / rate
  }
  get recognizedSeconds() {
    return this.recognized
  }
  get warning() {
    return this.note
  }
  text(index: number) {
    const page = this.pages.get(index)
    return page ? page.final + page.partial : ''
  }
  finalText(index: number) {
    return this.pages.get(index)?.final.trim() ?? ''
  }
  discard(index: number) {
    this.pages.delete(index)
  }

  private notify() {
    if (!this.cancelled.signal.aborted) this.onChange()
  }

  async start(index: number) {
    if (this.index !== -1 || this.stopped.signal.aborted) throw Error('本轮转写已启动或结束。')
    if (this.capacity <= 0) throw Error('本轮没有可用的转写时长。')
    this.index = index
    try {
      await this.connect()
      if (this.stopped.signal.aborted) throw Error()
      this.running = true
      this.notify()
    } catch (error) {
      const code = (error as { code?: string })?.code
      const message =
        code === 'quota_exhausted'
          ? quota
          : code === 'concurrency_limit'
            ? '已有实时转写在运行，请稍后再试。'
            : '无法连接 Anna 实时转写，请改用本机录音或仅计时。'
      this.stop(message, true)
      throw Error(message)
    }
  }

  private async connect() {
    const pending = this.open()
    let session: VoiceSession
    try {
      session = await bounded(pending, 20000, this.stopped.signal)
    } catch (error) {
      void pending.then((s) => s.end()).catch(() => {})
      throw error
    }
    if (this.stopped.signal.aborted || session.ended) {
      if (!session.ended) void session.end().catch(() => {})
      throw Error('转写已结束。')
    }
    const page: Page = { final: '', partial: '' }
    this.pages.set(this.index, page)
    const c: Channel = { session, page, dirty: false, done: false, outstanding: 0, unsubscribe: [] }
    this.channel = c
    const on = (event: string, fn: (payload: any) => void) => {
      const off = session.on(event, (data) => {
        if (!c.done && !this.cancelled.signal.aborted) fn(data)
      })
      if (typeof off === 'function') c.unsubscribe.push(() => off())
    }
    // Bind events to this page, never to the current slide pointer.
    on('asr_partial', ({ text }) => {
      if (typeof text === 'string') {
        page.partial = text
        this.notify()
      }
    })
    on('asr_final', ({ text }) => {
      if (typeof text === 'string' && text.trim()) {
        page.final += text
        page.partial = ''
        this.notify()
      }
    })
    on('asr_paused', (data) => {
      // A pause and a page change can both be waiting. A final sentence
      // alone doesn't identify which audio boundary the server has drained.
      if (data?.reason === 'flushed' && c.outstanding > 0 && --c.outstanding === 0) c.ack?.()
    })
    on('error', (e) => {
      c.ack?.()
      this.stop(e?.code === 'quota_exhausted' ? quota : interrupted, true)
    })
    on('quota_warning', () => this.stop(quota))
    on('ended', (usage) => {
      this.account(c, usage)
      if (this.channel === c) this.stop(interrupted, true)
    })
  }

  private account(c: Channel, usage?: Usage | null) {
    if (c.done) return
    c.done = true
    c.ack?.()
    for (const off of c.unsubscribe) off()
    c.unsubscribe.length = 0
    const seconds = usage?.total_asr_seconds
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) this.recognized += seconds
    if (c.page.partial && !this.note) this.note = incomplete
    c.page.partial = ''
  }

  private flush(c: Channel) {
    if (!c.dirty || c.done || c.session.ended) return c.flushed
    c.dirty = false
    if (c.outstanding++ === 0) {
      c.flushed = new Promise<void>((resolve) => {
        c.ack = resolve
      })
    }
    c.session.flushAudio()
    return c.flushed
  }

  private async close(c: Channel, skipFlush: boolean) {
    try {
      if (!skipFlush) {
        const flushed = this.flush(c)
        if (flushed) await bounded(flushed, 1800, this.cancelled.signal)
      }
    } catch {
      if (!this.note) this.note = incomplete
    }
    try {
      if (!c.done) {
        const usage = c.session.ended ? c.session.usage : await bounded(c.session.end(), 2500)
        this.account(c, usage)
      }
    } catch {
      this.account(c, c.session.usage)
      // A second session may not open until the first has actually closed.
      this.stop('未收到转写结束确认，请回听录音并核对 Anna 用量。', true)
    }
    this.notify()
  }

  private detach(skipFlush = false) {
    const c = this.channel
    this.channel = undefined
    if (c) this.closing = this.close(c, skipFlush)
  }

  private clearQueue() {
    if (this.buffered > 0 && !this.note) this.note = incomplete
    this.queue = []
    this.buffered = 0
  }

  private stop(reason = '', skipFlush = false) {
    this.running = false
    if (reason) this.note = reason
    this.stopped.abort()
    this.clearQueue()
    this.detach(skipFlush)
    this.notify()
  }

  private send(data: Int16Array) {
    const c = this.channel
    if (!c || !this.active || this.paused) return
    const chunk = data.subarray(0, this.capacity - this.sent)
    try {
      if (c.session.ended || c.session.sendAudio(chunk) === 0) throw Error()
    } catch {
      this.stop(interrupted, true)
      return
    }
    this.sent += chunk.length
    c.dirty = true
    if (this.sent >= this.capacity) this.stop(limitReached)
    else this.notify()
  }

  // Only one session is allowed per window. While the previous page finishes,
  // hold at most five seconds of new audio (under the bridge's upload buffer).
  private async connectNext() {
    this.connecting = true
    try {
      await this.closing
      if (!this.active || this.paused || !this.buffered) return
      await this.connect()
      const frames = this.queue
      this.queue = []
      this.buffered = 0
      for (const frame of frames) this.send(frame)
    } catch {
      if (this.active) this.stop(interrupted, true)
    } finally {
      this.connecting = false
    }
  }

  push(data: Int16Array) {
    if (!this.active || this.paused || !data.length) return
    if (this.channel) {
      this.send(data)
      return
    }
    const size = Math.min(data.length, this.capacity - this.sent - this.buffered)
    if (size <= 0) return
    if (this.buffered + size > 5 * rate) {
      this.stop('实时转写连接较慢，已切换为本机录音。')
      return
    }
    this.queue.push(data.slice(0, size))
    this.buffered += size
    if (!this.connecting) void this.connectNext()
  }

  pause(paused: boolean) {
    if (!this.active || this.paused === paused) return
    this.paused = paused
    if (paused) {
      this.clearQueue()
      try {
        if (this.channel) this.flush(this.channel)
      } catch {
        this.stop(interrupted, true)
      }
    }
    this.notify()
  }

  next(index: number) {
    if (!this.active || index === this.index) return
    this.clearQueue()
    this.detach()
    this.index = index
    this.paused = false
    this.notify()
  }

  finish(): Promise<void> {
    this.stop()
    return this.closing
  }

  cancel() {
    this.cancelled.abort()
    this.pages.clear()
    this.stop('', true)
  }
}
