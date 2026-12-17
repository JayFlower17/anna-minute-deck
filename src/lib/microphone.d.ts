export type TrialClip = { i: number; url: string; blob: Blob; text: string }
export type TrialCapture = {
  /** Mono signed PCM16 samples at 16 kHz, only during an active page. */
  pcm(data: Int16Array): void
  onInterrupt(): void
}

declare global {
  interface Window {
    trialMic: {
      open(capture?: TrialCapture): Promise<void>
      begin(index: number): void
      pause(paused: boolean): void
      stopPcm(): void
      finish(): Promise<TrialClip[]>
      discard(index: number): void
      clear(): void
      readonly active: boolean
      readonly warning: string
      readonly localSTT: boolean
    }
  }
}
