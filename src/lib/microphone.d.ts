export type TrialClip = { i: number; url: string; blob: Blob; text: string }

declare global {
  interface Window {
    trialMic: {
      open(): Promise<void>
      begin(index: number): void
      pause(paused: boolean): void
      finish(): Promise<TrialClip[]>
      discard(index: number): void
      clear(): void
      readonly active: boolean
      readonly warning: string
      readonly localSTT: boolean
    }
  }
}
