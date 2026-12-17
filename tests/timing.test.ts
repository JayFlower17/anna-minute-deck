import test from 'node:test'
import assert from 'node:assert/strict'
import { balance, spoken, fitSpeech } from '../src/lib/timing.ts'
import type { Outline, Slide } from '../src/lib/types.ts'
const pages = [15, 28, 55, 26, 30].map(
  (sec, i): Outline => ({
    id: String(i),
    title: '标题',
    point: '证据',
    sec,
    kind: 'claim',
    weight: 2,
    locked: false,
    source: [],
  }),
)
test('后续分配和保护锁定', () => {
  const b = balance(pages, 3, { index: 2, sec: 65, after: true })
  assert.deepEqual(
    b.map((s) => s.sec),
    [15, 28, 65, 21, 25],
  )
  assert.equal(pages[2].sec, 55)
  b[3].locked = true
  const c = balance(b, 3, { index: 2, sec: 70, after: true })
  assert.deepEqual(
    c.map((s) => s.sec),
    [15, 28, 70, 21, 20],
  )
  assert.throws(() => balance(b, 3, { index: 2, sec: 100, after: true }))
})
test('2–20 分钟 × 3–12 页守恒，至少五秒', () => {
  for (let m = 2; m <= 20; m++)
    for (let n = 3; n <= 12; n++) {
      const b = balance(
        Array.from({ length: n }, (_, i) => pages[i % pages.length]),
        m,
      )
      assert.equal(
        b.reduce((s, p) => s + p.sec, 0),
        spoken(m, n),
      )
      assert(b.every((p) => p.sec >= 5 && Number.isInteger(p.sec)))
    }
})
test('不截断核心句和次要句', () => {
  const s = { ...pages[0], sec: 5, core: '核心内容。' } as Slide
  assert.equal(fitSpeech(s, '短句。' + '很长'.repeat(15) + '。').extra, '短句。')
})
