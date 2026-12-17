import { LiveTranscription } from './realtime'
import { reserveSpeech, type VoicePass } from './platform'

// A single explicit opt-in covers just this rehearsal. No transcript or audio
// enters draft storage. Cancellation also covers a delayed permission grant.
export class LiveTrial {
  private cancelled = false
  private pass?: VoicePass
  private channel?: LiveTranscription
  private release?: Promise<void>
  private finishing?: Promise<void>
  private storageWarning = ''
  constructor(
    readonly limit: number,
    private redraw: () => void,
  ) {}
  get active() {
    return !!this.channel?.active
  }
  get sent() {
    return this.channel?.sentSeconds ?? 0
  }
  get recognized() {
    return this.channel?.recognizedSeconds ?? 0
  }
  get warning() {
    return [this.channel?.warning, this.storageWarning].filter(Boolean).join(' ')
  }
  text(i: number) {
    return this.channel?.text(i) ?? ''
  }
  finalText(i: number) {
    return this.channel?.finalText(i) ?? ''
  }
  pause(value: boolean) {
    this.channel?.pause(value)
  }
  next(i: number) {
    this.channel?.next(i)
  }
  async start(first: number, progress: (message: string) => void) {
    const mic = window.trialMic
    progress('等待麦克风授权…')
    await mic.open({
      pcm: (data) => this.channel?.push(data),
      onInterrupt: () => {
        void this.finish()
      },
    })
    if (this.cancelled) return
    progress('正在连接 Anna 实时转写…')
    this.pass = await reserveSpeech(this.limit)
    if (this.cancelled || this.finishing || !mic.active) {
      await this.refund()
      if (!this.cancelled) throw Error('录音已中断，请重新开始。')
      return
    }
    const stream = new LiveTranscription(this.pass.open, this.limit, () => {
      if (this.cancelled) return
      if (!stream.active) mic.stopPcm()
      this.redraw()
    })
    this.channel = stream
    await stream.start(first)
    if (this.cancelled) return
    if (document.hidden) throw Error('页面已隐藏，未发送语音。请回到前台后重新开始。')
    mic.begin(first)
    if (!mic.active || !stream.active) throw Error(mic.warning || '转写已中断，请重新开始。')
  }
  private async refund() {
    if (!this.pass) return
    this.release ??= this.pass.settle(this.sent).catch(() => {
      this.storageWarning = '时长未能同步，已保留本轮预留秒数。'
    })
    await this.release
  }
  finish() {
    if (this.finishing) return this.finishing
    window.trialMic.stopPcm()
    this.finishing = (async () => {
      try {
        await this.channel?.finish()
      } finally {
        await this.refund()
      }
    })()
    return this.finishing
  }
  cancel() {
    this.cancelled = true
    this.channel?.cancel()
    void this.refund()
  }
}
