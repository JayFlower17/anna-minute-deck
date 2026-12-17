import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { LiveTranscription, type VoiceSession, type Usage } from '../src/lib/realtime.ts'

class Voice implements VoiceSession {
  private handlers = new Map<string, (data: unknown) => void>()
  sent: number[] = []
  flushes = 0
  ends = 0
  acknowledge = true
  ended = false
  usage: Usage = { total_asr_seconds: 0.2, total_tts_characters: 0 }
  on(event: string, cb: (data: any) => void) {
    this.handlers.set(event, cb)
    return () => this.handlers.delete(event)
  }
  emit(event: string, data: unknown) {
    this.handlers.get(event)?.(data)
  }
  sendAudio(chunk: Int16Array) {
    this.sent.push(chunk.length)
    return 1
  }
  flushAudio() {
    this.flushes++
    if (this.acknowledge) this.emit('asr_paused', { reason: 'flushed' })
  }
  async end() {
    this.ends++
    this.ended = true
    this.emit('ended', this.usage)
    return this.usage
  }
}
const chunk = () => new Int16Array(3200)
const noop = () => {}

test('实时字幕替换临时结果，暂停不发送，结束保留正式句且不重复结算', async () => {
  const voice = new Voice()
  const live = new LiveTranscription(async () => voice, 30, noop)
  await live.start(2)
  live.push(chunk())
  voice.emit('asr_partial', { text: '从' })
  voice.emit('asr_partial', { text: '从36%' })
  assert.equal(live.text(2), '从36%')
  assert.equal(live.finalText(2), '')
  live.pause(true)
  live.push(chunk())
  voice.emit('asr_final', { text: '从36%' })
  voice.emit('llm_start', {})
  assert.equal(live.active, true)
  live.pause(false)
  live.push(chunk())
  voice.emit('asr_partial', { text: '到4' })
  assert.equal(live.text(2), '从36%到4')
  voice.emit('asr_final', { text: '到42%。' })
  await Promise.all([live.finish(), live.finish()])
  live.push(chunk())
  voice.emit('asr_final', { text: '迟到' })
  assert.equal(live.finalText(2), '从36%到42%。')
  assert.deepEqual(voice.sent, [3200, 3200])
  assert.equal(live.sentSeconds, 0.4)
  assert.equal(live.recognizedSeconds, 0.2)
  assert.equal(voice.flushes, 2)
  assert.equal(voice.ends, 1)
  live.discard(2)
  assert.equal(live.finalText(2), '')
})

test('上一页尾句回到上一页，下一页在会话释放后才发帧，整轮按样本数截断', async () => {
  const first = new Voice(),
    second = new Voice()
  first.acknowledge = false
  let opens = 0
  const live = new LiveTranscription(async () => (++opens === 1 ? first : second), 0.25, noop)
  await live.start(0)
  live.push(chunk())
  live.next(1)
  live.push(chunk())
  await tick()
  assert.equal(opens, 1)
  first.emit('asr_final', { text: '第一页。' })
  first.emit('asr_paused', { reason: 'flushed' })
  await tick()
  assert.equal(first.ends, 1)
  assert.equal(live.finalText(0), '第一页。')
  assert.equal(live.text(1), '')
  assert.equal(live.active, false)
  assert.match(live.warning, /时限/)
  live.push(chunk())
  live.next(2)
  live.push(chunk())
  await live.finish()
  assert.equal(opens, 2)
  assert.deepEqual(second.sent, [800])
  assert.equal(second.ends, 1)
  assert.equal(live.sentSeconds, 0.25)
  assert.equal(live.recognizedSeconds, 0.4)
})

test('暂停后立即继续并翻页，等待两次音频确认再关闭，保留本页尾句', async () => {
  const voice = new Voice()
  voice.acknowledge = false
  const live = new LiveTranscription(async () => voice, 30, noop)
  await live.start(0)
  live.push(chunk())
  live.pause(true)
  live.pause(false)
  live.push(chunk())
  live.next(1)
  assert.equal(voice.flushes, 2)
  voice.emit('asr_final', { text: '从36%' })
  voice.emit('asr_paused', { reason: 'flushed' })
  await tick()
  assert.equal(voice.ends, 0)
  voice.emit('asr_final', { text: '提升到42%。' })
  voice.emit('asr_paused', { reason: 'flushed' })
  await live.finish()
  assert.equal(voice.ends, 1)
  assert.equal(live.finalText(0), '从36%提升到42%。')
  assert.equal(live.text(1), '')
  assert.equal(live.warning, '')
})

test('正在等待授权时取消，延迟打开的连接也会释放', async () => {
  let resolve!: (voice: Voice) => void
  const pending = new Promise<Voice>((r) => {
    resolve = r
  })
  const voice = new Voice()
  const live = new LiveTranscription(() => pending, 5, noop)
  const opening = live.start(0)
  live.cancel()
  await assert.rejects(opening)
  resolve(voice)
  await tick()
  assert.equal(voice.ends, 1)
  assert.equal(live.active, false)
  assert.deepEqual(voice.sent, [])
})

test('翻页时立即结束，未发送的音频不会补发或开启新会话', async () => {
  const voice = new Voice()
  let opens = 0
  const live = new LiveTranscription(
    async () => {
      opens++
      return voice
    },
    5,
    noop,
  )
  await live.start(0)
  live.push(chunk())
  live.next(1)
  live.push(chunk())
  await live.finish()
  await tick()
  assert.equal(opens, 1)
  assert.deepEqual(voice.sent, [3200])
  assert.match(live.warning, /未能转写/)
})

test('连接错误和额度不足均停发，不自动重试，不把未确认字幕用作原话', async () => {
  for (const event of ['error', 'quota_warning', 'ended']) {
    const voice = new Voice()
    let opens = 0
    const live = new LiveTranscription(
      async () => {
        opens++
        return voice
      },
      15,
      noop,
    )
    await live.start(0)
    live.push(chunk())
    voice.emit('asr_final', { text: '最终句。' })
    voice.emit('asr_partial', { text: '待确认' })
    voice.emit(event, { code: 'upstream_failure' })
    live.push(chunk())
    live.next(1)
    live.push(chunk())
    await live.finish()
    assert.equal(opens, 1)
    assert.equal(live.active, false)
    assert.ok(live.warning)
    assert.equal(live.text(0), '最终句。')
    assert.equal(live.finalText(0), '最终句。')
    assert.deepEqual(voice.sent, [3200])
    live.cancel()
    assert.equal(live.finalText(0), '')
  }
})

test('无时限不建立连接，宿主拒绝时仅尝试一次', async () => {
  let opens = 0
  const open = async () => {
    opens++
    throw { code: 'quota_exhausted' }
  }
  await assert.rejects(new LiveTranscription(open, NaN, noop).start(0), /时长/)
  const live = new LiveTranscription(open, 5, noop)
  await assert.rejects(live.start(0), /额度/)
  live.push(chunk())
  await assert.rejects(live.start(1))
  assert.equal(opens, 1)
  assert.equal(live.active, false)
})
