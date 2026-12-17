import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleBrief, makeOutline, makeSlides } from '../src/lib/generation'
import { practice, checklist, version, target } from '../src/lib/practice'
import { checkPointUnits, reviewTrial } from '../src/lib/training'
test('按本页核对试讲中的百分比与百分点，保留相对增幅和正确的原话', async () => {
  const sample = (await makeSlides(sampleBrief, await makeOutline(sampleBrief)))[2]
  const page = { ...sample, extra: '激活率相差6个百分点。' }
  const mismatch = checkPointUnits(page, '两组各有500人。旧版首日激活率为36%，新版为42%，所以新版提高了6%。')
  assert.equal(mismatch?.quote, '提高了6%')
  assert.match(mismatch?.unit || '', /6\s*个百分点/)
  assert.equal(checkPointUnits(page, '提高了6个百分点，相对增长约16.7%。'), undefined)
  assert.equal(checkPointUnits(page, '增长了3.1%，再看一下新版提高了6％。')?.quote, '提高了6％')
})
test('每份稿配套的限时清单优先选择超时页，改稿后使用新版状态', async () => {
  const rows = await makeSlides(sampleBrief, await makeOutline(sampleBrief))
  const second = rows[1]
  const history = { [second.id]: [{ version: version(second), seconds: second.sec + 3 }] }
  assert.equal(target(rows, {}), 2)
  assert.equal(target(rows, history), 1)
  assert.match(checklist('测试', 3, rows, history), /讲述 02:34/)
  assert.match(practice(second, history).status, /超时 3 秒/)
  assert.match(practice({ ...second, body: '改过正文' }, history).status, /重练/)
  assert.equal(practice({ ...second, sec: 60 }, history).last, undefined)
  assert.equal(practice({ ...second, core: '', extra: '' }, history).problem, '缺讲稿')
})

test('深度复盘需要原话，最多修正一轮，失败不自动重试', async () => {
  const page = (await makeSlides(sampleBrief, await makeOutline(sampleBrief)))[2]
  let calls = 0
  const options = {
    page,
    seconds: 32,
    text: '首日激活率提高了 6%。',
    rounds: 8,
    online: true,
    stopped: () => false,
    onRound: () => {},
    complete: async () => {
      calls++
      return JSON.stringify({ quote: '不存在的原话', issue: '提醒', drill: '再试', patch: null })
    },
  }
  await assert.rejects(reviewTrial({ ...options, text: '' }))
  assert.equal(calls, 0)
  await assert.rejects(reviewTrial(options))
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(
    reviewTrial({
      ...options,
      complete: async () => {
        calls++
        throw Error('超时')
      },
    }),
  )
  assert.equal(calls, 1)
  const result = await reviewTrial({ ...options, online: false, complete: async () => '' })
  assert.match(result.issue, /百分点/)
  assert.match(result.patch?.key || '', /百分点/)
})
