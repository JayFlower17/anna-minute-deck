export type Brief = {
  title: string
  material: string
  audience: string
  goal: string
  minutes: number
  pages: number | 'auto'
}
export type Kind = 'lead' | 'claim' | 'data' | 'steps' | 'decision'
export type Outline = {
  id: string
  title: string
  point: string
  kind: Kind
  weight: number
  source: number[]
  sec: number
  locked: boolean
}
export type Metric = { label: string; value: string; detail: string }
export type Slide = Outline & {
  body: string
  core: string
  extra: string
  key: string
  check: string
  metrics: Metric[]
}
export type Request = {
  stage: 'outline' | 'slides' | 'feedback'
  system: string
  prompt: string
  maxTokens: number
}
export type Completion = (req: Request) => Promise<string>
export type Decoration = {
  kind: 'rect' | 'ellipse' | 'roundRect' | 'image'
  x: number
  y: number
  w: number
  h: number
  color?: string
  src?: string
}
export type Style = {
  bg: string
  fg: string
  sub: string
  accent: string
  track: string
  decor: Decoration[]
}
export type Theme = {
  name: string
  label: string
  head: string
  body: string
  scheme: Record<string, string>
  pages: Style[]
  partial?: boolean
  scaled?: boolean
}
