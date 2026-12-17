import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import type { TrialCapture } from '../src/lib/microphone.js'

const code = readFileSync(new URL('../src/lib/microphone.js', import.meta.url), 'utf8')

function environment(rate = 16000) {
  const stats = { opened: 0, closed: 0, interrupted: 0, frames: [] as number[][] }
  const track = Object.assign(new EventTarget(), {
    enabled: true,
    readyState: 'live',
    stop() {
      this.readyState = 'ended'
    },
  })
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const mediaDevices = {
    async getUserMedia() {
      stats.opened++
      return stream
    },
  }
  type Channel = { getChannelData(index: number): Float32Array }
  type Processor = {
    onaudioprocess: ((e: { inputBuffer: Channel; outputBuffer: Channel }) => void) | null
  }
  const nodes: Processor[] = []
  const node = () => ({ connect() {}, disconnect() {} })
  class AudioContext {
    state = 'running'
    sampleRate = rate
    constructor(config: AudioContextOptions) {
      assert.equal(config.sampleRate, 16000)
    }
    createMediaStreamSource(input: unknown) {
      assert.equal(input, stream)
      return node()
    }
    createScriptProcessor(size: number, channels: number) {
      assert.equal(size, 2048)
      assert.equal(channels, 1)
      const proc = { ...node(), onaudioprocess: null }
      nodes.push(proc)
      return proc
    }
    async close() {
      stats.closed++
      this.state = 'closed'
    }
  }
  class MediaRecorder {
    state = 'inactive'
    onstop?: () => void
    constructor(input: unknown) {
      assert.equal(input, stream)
    }
    start() {
      this.state = 'recording'
    }
    pause() {
      this.state = 'paused'
    }
    resume() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      this.onstop?.()
    }
  }
  const window = Object.assign(new EventTarget(), { AudioContext, MediaRecorder }) as unknown as Window
  runInNewContext(code, {
    navigator: { mediaDevices },
    MediaRecorder,
    window,
    Blob,
    URL,
    setTimeout: (f: () => void) => setTimeout(f, 5).unref(),
  })
  const capture: TrialCapture = {
    pcm(data) {
      stats.frames.push(Array.from(data))
    },
    onInterrupt() {
      stats.interrupted++
    },
  }
  const callback = () => {
    const send = nodes.at(-1)?.onaudioprocess
    assert.ok(send)
    return () => {
      const silent = new Float32Array(4).fill(1)
      send({
        inputBuffer: { getChannelData: () => Float32Array.of(-2, 0, 0.5, 1) },
        outputBuffer: { getChannelData: () => silent },
      })
      assert.deepEqual(Array.from(silent), [0, 0, 0, 0])
    }
  }
  return { mic: window.trialMic, capture, stats, track, nodes, callback }
}

test('实时识别只复用一条录音音轨，暂停、翻页和停止后拒绝迟到的旧帧', async () => {
  const { mic, capture, stats, track, nodes, callback } = environment()
  await mic.open(capture)
  assert.equal(track.enabled, false)
  assert.equal(nodes.length, 0)
  mic.begin(0)
  const first = callback()
  first()
  assert.deepEqual(stats.frames, [[-32768, 0, 16384, 32767]])
  mic.pause(true)
  first()
  assert.equal(track.enabled, false)
  mic.pause(false)
  first()
  const resumed = callback()
  resumed()
  mic.begin(1)
  resumed()
  const second = callback()
  second()
  mic.stopPcm()
  second()
  mic.begin(2)
  second()
  assert.equal(mic.active, true)
  assert.equal(stats.frames.length, 3)
  assert.equal(nodes.length, 3)
  assert.equal(stats.closed, 1)
  const clips = await mic.finish()
  assert.equal(clips.length, 3)
  assert.equal(track.readyState, 'ended')
  assert.equal(stats.interrupted, 0)
  assert.equal(stats.opened, 1)
})

test('麦克风意外断开时只通知一次，关闭处理器并丢弃后续输入', async () => {
  const { mic, capture, stats, track, callback } = environment()
  await mic.open(capture)
  mic.begin(0)
  const send = callback()
  track.dispatchEvent(new Event('ended'))
  send()
  mic.clear()
  assert.equal(stats.frames.length, 0)
  assert.equal(stats.interrupted, 1)
  assert.equal(stats.closed, 1)
  assert.equal(mic.active, false)
})

test('无法提供 16 kHz 时关闭音轨，拒绝以错误速率发送帧', async () => {
  const { mic, capture, stats, track } = environment(48000)
  await assert.rejects(mic.open(capture), /实时语音/)
  assert.equal(stats.closed, 1)
  assert.equal(track.readyState, 'ended')
  assert.equal(stats.interrupted, 0)
})

test('等待授权时离开，迟到的麦克风输入当即释放', async () => {
  const { mic, capture, stats, track } = environment()
  const opening = mic.open(capture)
  mic.clear()
  await assert.rejects(opening, /取消/)
  assert.equal(track.readyState, 'ended')
  assert.equal(mic.active, false)
  assert.equal(stats.interrupted, 0)
})

test('在线发送异常时保留本机录音，翻页不会重新发送', async () => {
  const { mic, capture, stats, nodes, callback } = environment()
  await mic.open({
    ...capture,
    pcm() {
      throw new Error('closed')
    },
  })
  mic.begin(0)
  const send = callback()
  send()
  send()
  mic.begin(1)
  assert.equal(mic.active, true)
  assert.equal(nodes.length, 1)
  assert.equal(stats.interrupted, 1)
  assert.equal(stats.closed, 1)
  mic.clear()
})
