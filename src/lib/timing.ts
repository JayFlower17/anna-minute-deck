import type { Outline, Slide } from './types'
export const fmt = (seconds: number) =>
  [Math.floor(Math.max(seconds, 0) / 60), Math.floor(Math.max(seconds, 0) % 60)]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
export const estimate = (text: string) => Math.ceil(text.replace(/[\s，。、；？！“”]/g, '').length / 4)
export const speech = (p: Slide) => [p.core, p.extra].filter(Boolean).join('\n\n')
export const spoken = (minutes: number, n: number) => minutes * 54 - 2 * (n - 1)
export const minSec = 5
export const recommendCount = (minutes: number) => Math.max(3, Math.min(12, Math.round(0.7 * minutes + 1)))
export function balance<T extends Outline>(
  items: T[],
  minutes: number,
  edit?: { index: number; sec: number; after?: boolean },
): T[] {
  if (!Number.isInteger(minutes) || minutes < 2 || minutes > 20 || items.length < 3 || items.length > 12)
    throw Error('请设置 2–20 分钟和 3–12 页。')
  if (edit && (!items[edit.index] || !Number.isInteger(edit.sec) || edit.sec < minSec))
    throw Error('每页至少保留 5 秒，请填写整数。')
  let available = spoken(minutes, items.length)
  const out = items.map((s, i) => ({ ...s, sec: i === edit?.index ? edit.sec : s.sec }))
  const active: number[] = []
  out.forEach((page, i) => {
    if (page.locked || i === edit?.index || (edit?.after && i < edit.index)) {
      if (!Number.isInteger(page.sec) || page.sec < minSec) throw Error('请先调整锁定页的时间。')
      available -= page.sec
    } else active.push(i)
  })
  if (available < minSec * active.length || (!active.length && available !== 0))
    throw Error('可调时间不足。请解锁其他页、扩大分配范围或延长总时长。')
  const weights = active.map((i) => Math.max(0, (out[i].sec || 0) - minSec))
  let sum = weights.reduce((a, b) => a + b, 0)
  if (!sum) {
    active.forEach((i, j) => {
      weights[j] = Math.max(1, out[i].weight)
    })
    sum = weights.reduce((a, b) => a + b, 0)
  }
  let left = available
  const rank = active.map((i, j) => {
    const target = ((available - minSec * active.length) * weights[j]) / sum
    out[i].sec = minSec + Math.floor(target)
    left -= out[i].sec
    return { i, r: target % 1 }
  })
  rank
    .sort((a, b) => b.r - a.r)
    .slice(0, left)
    .forEach(({ i }) => out[i].sec++)
  return out
}
export function fitSpeech(s: Slide, extra: string): Slide {
  const parts = extra.match(/[^。！？!?\n]+[。！？!?]?/g) || []
  let chosen = ''
  for (const part of parts) {
    if (estimate(s.core + chosen + part) > s.sec) break
    chosen += part
  }
  return { ...s, extra: chosen }
}
