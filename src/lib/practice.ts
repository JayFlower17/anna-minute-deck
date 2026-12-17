import { estimate, fmt, speech, spoken } from './timing'
import type { Slide } from './types'

export type History = Record<string, { version: string; seconds: number }[]>
// The record is valid only for the practiced text, facts and target. A change
// of colour or font alone should not force the speaker to practise again.
export function version(p: Slide) {
  const text = JSON.stringify([p.title, p.body, p.metrics, p.sec, p.core, p.extra, p.key, p.check])
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}
export function practice(p: Slide, records: History) {
  const runs = records[p.id] || []
  const current = version(p)
  const last = runs
    .slice()
    .reverse()
    .find((r) => r.version === current)?.seconds
  const short = !speech(p).trim()
  const gap = last === undefined ? 0 : last - p.sec
  const status =
    last === undefined
      ? runs.length
        ? '有改动，建议重练'
        : '还没练过'
      : gap > 0
        ? '上次超时 ' + gap + ' 秒'
        : '上次 ' + last + ' 秒'
  const problem = short
    ? '缺讲稿'
    : /待补充/.test(p.body + p.title)
      ? '有待补内容'
      : estimate(speech(p)) > p.sec
        ? '稿长可能超时'
        : ''
  return {
    last,
    status,
    problem,
    score: (gap > 0 ? 10000 + gap : last === undefined ? 5000 : 0) + p.weight * 100 + p.sec,
  }
}
export const target = (slides: Slide[], records: History) =>
  slides.map((p, i) => ({ ...practice(p, records), i })).sort((a, b) => b.score - a.score)[0].i
export function checklist(title: string, minutes: number, slides: Slide[], records: History) {
  const focus = target(slides, records)
  return [
    title + ' · 限时练习清单',
    '限时 ' +
      minutes +
      ' 分钟，讲述 ' +
      fmt(spoken(minutes, slides.length)) +
      '，翻页 ' +
      2 * (slides.length - 1) +
      ' 秒，机动 ' +
      minutes * 6 +
      ' 秒。',
    '',
    '第一遍　看稿读开场，再练第 ' + (focus + 1) + ' 页「' + slides[focus].title + '」。',
    '第二遍　只看关键词，逐页复述。超时先删补充说明，保留结论和证据。',
    '第三遍　全稿脱稿试讲，计入翻页和停顿。没讲清的页单独再练。',
    ...slides.flatMap((p, i) => {
      const { status, problem } = practice(p, records)
      return [
        '',
        '□ ' +
          String(i + 1).padStart(2, '0') +
          '　' +
          p.title +
          '　' +
          fmt(p.sec) +
          (p.weight === 5 ? '　重点' : ''),
        [status, problem].filter(Boolean).join(' · '),
        '关键词　' + (p.key || '待补充'),
        '自查　' + (p.check || '这一页能用一句话讲清吗？'),
        '核心句　' + (p.core || '待补充'),
        ...(p.extra ? ['补充　' + p.extra] : []),
      ]
    }),
  ].join('\r\n')
}
