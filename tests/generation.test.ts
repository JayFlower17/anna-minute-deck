import assert from 'node:assert/strict'
import test from 'node:test'
import { makeOutline, makeSlides, sampleBrief } from '../src/lib/generation.ts'
import type { Brief, Completion, Outline, Request } from '../src/lib/types.ts'

const brief: Brief = {
  title: '借阅服务改造',
  minutes: 4,
  pages: 3,
  audience: '馆员',
  goal: '确定下周试点范围',
  material: '读者在午休时间排队。\r\n\n服务台自助借书占比由 37% 升到 45%。\n试点范围暂定东馆。',
}
const outline = [
  { title: '午间排队', point: '午休出现排队。', source: [1], weight: 1, sec: 35, kind: 'lead' },
  { title: '自助借阅', point: '占比由 37% 升至 45%。', source: [2], weight: 4, sec: 90, kind: 'data' },
  { title: '下一步', point: '先在东馆试点。', source: [3], weight: 2, sec: 87, kind: 'decision' },
]
const slides = outline.map((page, i) => ({
  id: 'p' + (i + 1),
  body: page.point,
  core: page.point,
  extra: '',
  key: page.title,
  check: '能否说明原因？',
  metrics: i === 1 ? [{ label: '目前占比', value: '45%', detail: '服务台自助借书' }] : [],
}))
const reply =
  (data: object): Completion =>
  async () =>
    JSON.stringify(data)

test('本地示例分两阶段，数据由人数和分母计算', async () => {
  const rows = await makeOutline(sampleBrief)
  assert.deepEqual(
    rows.map((p) => p.sec),
    [15, 28, 55, 26, 30],
  )
  assert(rows.every((p) => !p.locked && !('core' in p) && !('body' in p)))
  const deck = await makeSlides(sampleBrief, rows)
  assert.deepEqual(
    deck[2].metrics.map((m) => m.value),
    ['36%', '42%'],
  )
  assert.match(deck[2].title, /6 个百分点/)
  assert(deck.every((p) => p.core && p.check && p.key && p.extra))
  const edited = { ...sampleBrief, material: sampleBrief.material.replace('210', '200') }
  const revised = await makeSlides(edited, await makeOutline(edited))
  assert.deepEqual(
    revised[2].metrics.map((m) => m.value),
    ['36%', '40%'],
  )
  assert.match(revised[2].title, /4 个百分点/)
  assert.match(revised[2].body, /多激活 20 人/)
  assert.doesNotMatch(JSON.stringify(revised), /210|42%|6 个百分点/)
})

test('用户删除、增加、调序与修改论点后按确认稿成文', async () => {
  const rows = await makeOutline(sampleBrief)
  const added: Outline = { ...rows[3], id: 'new', point: '仅面向首批志愿者开放。', source: [] }
  const edited = [
    { ...rows[2], title: '结果待复核', point: '等待核实分母。', sec: 18, locked: true },
    added,
    rows[0],
    rows[4],
  ]
  const deck = await makeSlides(sampleBrief, edited)
  assert.deepEqual(
    deck.map((p) => p.id),
    ['p3', 'new', 'p1', 'p5'],
  )
  assert.equal(deck[0].body, edited[0].point)
  assert.deepEqual(deck[0].metrics, [])
  assert.equal(deck[1].core, added.point)
  assert.equal(deck[0].title, edited[0].title)
  assert.equal(deck[0].locked, true)
  assert.equal(deck[0].sec, 18)
  assert.match(deck[2].key, /安卓试点/)
})

test('材料模式保留非空行行号，主题模式用待补充问题代替虚构数据', async () => {
  const rows = await makeOutline(brief)
  assert.deepEqual(
    rows.map((p) => p.source),
    [[1], [2], [3]],
  )
  const draft = await makeSlides(brief, rows)
  assert.match(draft[1].core, /37%.*45%/)
  assert.deepEqual(
    draft[1].metrics.map((m) => m.value),
    ['37%', '45%'],
  )
  assert.match(draft[2].body, /东馆/)
  assert.doesNotMatch(JSON.stringify(draft), /安卓|激活率/)
  for (let pages = 3; pages <= 12; pages++) {
    const topic = { ...brief, material: '', pages }
    const plan = await makeOutline(topic)
    assert.equal(plan.length, pages)
    assert(plan.every((row) => !row.source.length))
    const content = await makeSlides(topic, plan)
    assert.match(content[0].title, /借阅服务改造/)
    assert.match(content[1].body, /待补充/)
    assert(content.every((p) => p.metrics.length === 0 && !/\d/.test(p.core)))
  }
})

test('每阶段恰好一次调用，按 id 合并回复，正文仅发送引用行和确认的大纲', async () => {
  const calls: Request[] = []
  const provider: Completion = async (req) => {
    calls.push(req)
    assert(!req.system.includes(brief.title))
    assert(req.maxTokens > 0)
    return req.stage === 'outline'
      ? ['```json', JSON.stringify({ outline }), '```'].join('\n')
      : JSON.stringify({ slides: [slides[1], slides[0], { ...slides[2], id: 'new' }] })
  }
  const [a, b, c] = await makeOutline(brief, provider)
  assert.deepEqual(
    calls.map((c) => c.stage),
    ['outline'],
  )
  assert.equal(JSON.parse(calls[0].prompt).sources[1].line, 2)
  const approved = [{ ...b, title: '自助率', sec: 66, locked: true }, { ...c, source: [], id: 'new' }, a]
  const deck = await makeSlides(brief, approved, provider)
  assert.deepEqual(
    calls.map((c) => c.stage),
    ['outline', 'slides'],
  )
  const prompt = JSON.parse(calls[1].prompt)
  assert.deepEqual(prompt.outline, approved)
  assert.deepEqual(
    prompt.sources.map((s: { line: number }) => s.line),
    [1, 2],
  )
  assert.deepEqual(
    deck.map((p) => p.id),
    ['p2', 'new', 'p1'],
  )
  assert.equal(deck[0].sec, 66)
  assert.equal(deck[0].title, '自助率')
  assert.equal(deck[0].locked, true)
  assert.equal(deck[0].body, slides[1].body)
})

test('无效输入不发起调用，服务异常不自动重试或回退成本地示例', async () => {
  let count = 0
  const fail: Completion = async () => {
    count++
    throw new Error('连接中断')
  }
  await assert.rejects(makeOutline({ ...brief, title: ' ', material: '\n' }, fail), /主题或粘贴材料/)
  await assert.rejects(makeOutline({ ...brief, minutes: 21 }, fail), /分钟/)
  const rows = await makeOutline(brief)
  await assert.rejects(makeSlides(brief, [rows[0], rows[0], rows[2]], fail), /编号重复/)
  assert.equal(count, 0)
  await assert.rejects(makeOutline(sampleBrief, fail), /连接中断/)
  await assert.rejects(makeSlides(brief, rows, fail), /连接中断/)
  assert.equal(count, 2)
})

test('拒绝截断结果、越界来源、页数不符、非法权重、额外字段、缺页和虚构指标', async () => {
  await assert.rejects(
    makeOutline(brief, async () => '{"outline":['),
    /格式无法读取/,
  )
  await assert.rejects(makeOutline(brief, reply({ outline: [...outline, outline[0]] })), /需要 3 页/)
  for (const change of [{ source: [4] }, { source: [1, 1] }, { weight: 0 }, { body: '提前成稿' }]) {
    await assert.rejects(
      makeOutline(brief, reply({ outline: [{ ...outline[0], ...change }, ...outline.slice(1)] })),
    )
  }
  await assert.rejects(
    makeOutline(brief, reply({ outline: [{ ...outline[0], title: '排队 45 分钟' }, ...outline.slice(1)] })),
    /数字、单位和引用行/,
  )
  const rows = await makeOutline(brief, reply({ outline }))
  for (const change of [
    { id: 'p1' },
    { id: 'p9' },
    { title: '覆盖标题' },
    { body: '超'.repeat(101) },
    { core: '增加 45 个百分点。' },
    { extra: '出现 99% 的增长。' },
    { metrics: [{ label: '占比', value: '99%', detail: '' }] },
  ]) {
    await assert.rejects(
      makeSlides(brief, rows, reply({ slides: [slides[0], { ...slides[1], ...change }, slides[2]] })),
    )
  }
})

test('在线逐字段校验只剔除无依据内容，同时告知用户，不重复请求', async () => {
  const plan = await makeOutline(brief, reply({ outline }))
  let count = 0,
    notice = ''
  const fixed = await makeSlides(
    brief,
    plan,
    async () => {
      count++
      return JSON.stringify({
        slides: [
          slides[0],
          {
            ...slides[1],
            extra: '新增 99% 的涨幅。',
            metrics: [{ label: '增长', value: '99%', detail: '' }],
          },
          slides[2],
        ],
      })
    },
    (s) => {
      notice = s
    },
  )
  assert.equal(count, 1)
  assert.equal(fixed[1].core, slides[1].core)
  assert.equal(fixed[1].extra, '')
  assert.deepEqual(fixed[1].metrics, [])
  assert.match(notice, /2 页指标/)
  await assert.rejects(
    makeSlides(brief, plan, reply({ slides: [slides[0], slides[0], slides[2]] }), () => {}),
    /编号不一致/,
  )
})
test('计算结果随材料变化，模型只能在引用行对应的页面使用这些结果', async () => {
  const revised = { ...sampleBrief, material: sampleBrief.material.replace('210', '200') }
  const plan = await makeOutline(revised)
  const rows = plan.map(({ id, locked, ...rest }) => rest)
  const verified = await makeOutline(revised, async (req) => {
    assert.match(JSON.parse(req.prompt).derived.text, /40%.*4 个百分点.*20 人/)
    return JSON.stringify({ outline: rows })
  })
  assert.deepEqual(verified, plan)
  rows[2].source = [2]
  await assert.rejects(makeOutline(revised, reply({ outline: rows })), /第 3 页/)
})
