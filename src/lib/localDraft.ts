import type { Brief, Kind, Metric, Outline, Slide } from './types'
import { minSec, spoken } from './timing'

// Deterministic offline fixtures. These are never used to recover a failed model call.
export const sampleBrief: Brief = {
  title: '新用户引导改版评审',
  minutes: 3,
  pages: 5,
  audience: '产品负责人',
  goal: '决定是否扩大安卓新用户试点',
  material: [
    '本次评审希望产品负责人决定，是否扩大安卓新用户试点。',
    '新版将首次引导从 5 步缩短为 3 步。试验只覆盖安卓新用户，对比首日激活率。',
    '旧版和新版各有 500 人，旧版首日激活 180 人，新版首日激活 210 人。',
    'iOS 尚未试验，长期留存仍待验证。',
    '建议向 20% 的安卓新用户开放新版，观察 7 天后复盘。',
  ].join('\n'),
}
const demoLines = sampleBrief.material.split('\n')
type Plan = Omit<Outline, 'id' | 'locked'>
type Copy = Omit<Slide, keyof Outline>

/** Match the actual example's source lines, never a title or the mere presence of a number. */
export function activation(lines: string[]) {
  if (lines.length !== demoLines.length || demoLines.some((s, i) => i !== 2 && lines[i] !== s)) return
  const match = /^旧版和新版各有 (\d{1,6}) 人，旧版首日激活 (\d{1,6}) 人，新版首日激活 (\d{1,6}) 人。$/.exec(
    lines[2],
  )
  if (!match) return
  const [size, before, after] = match.slice(1).map(Number)
  if (size === 0 || before > size || after > size) return
  const rates = [before, after].map((n) => Math.round((n * 10000) / size) / 100)
  const [beforeRate, afterRate] = rates.map((rate) => rate + '%')
  const delta = Math.round(Math.abs(rates[1] - rates[0]) * 100) / 100
  if (delta === 0 && before !== after) return
  const difference = !delta ? '与旧版持平' : `${after > before ? '高出' : '低于旧版'} ${delta} 个百分点`
  const count =
    after === before
      ? '两版激活人数相同'
      : `新版比旧版${after > before ? '多' : '少'}激活 ${Math.abs(after - before)} 人`
  return { size, before, after, beforeRate, afterRate, difference, count }
}
type Facts = NonNullable<ReturnType<typeof activation>>

function examplePlan(f: Facts): Plan[] {
  return [
    {
      title: '是否扩大安卓新用户试点？',
      kind: 'lead',
      source: [1],
      weight: 1,
      sec: 15,
      point: '先看改版后的首日表现，再决定试点范围。',
    },
    {
      title: '首次引导从 5 步缩短到 3 步',
      kind: 'claim',
      source: [2, 3],
      weight: 3,
      sec: 28,
      point: `新旧版各有 ${f.size} 名安卓新用户，比较首日激活率。`,
    },
    {
      title: `新版首日激活率${f.difference}`,
      kind: 'data',
      source: [3],
      weight: 5,
      sec: 55,
      point: `旧版 ${f.beforeRate}，新版 ${f.afterRate}。两组各 ${f.size} 人，${f.count}。`,
    },
    {
      title: '试验结果适用于哪些用户？',
      kind: 'claim',
      source: [2, 4],
      weight: 2,
      sec: 26,
      point: '目前仅覆盖安卓新用户。iOS 尚未试验，长期留存仍待验证。',
    },
    {
      title: '申请扩大至 20% 的安卓新用户',
      kind: 'decision',
      source: [5],
      weight: 3,
      sec: 30,
      point: '建议先开放部分流量，观察 7 天后复盘，再决定是否继续扩大范围。',
    },
  ]
}

// Associated with the approved point, not with the page's current array position.
function exampleCopy(index: number, f: Facts, row: Plan): Copy {
  const drafts: Copy[] = [
    {
      body: row.point,
      core: '今天想请大家决定，是否扩大安卓新用户试点。',
      extra: '我会先讲这轮试验的结果，再说下一步的建议。',
      key: '新版引导 · 安卓试点 · 决定范围',
      check: '听众知道今天需要做什么决定吗？',
      metrics: [],
    },
    {
      body: row.point,
      core: `新版引导从五步缩短成三步。新旧版各有 ${f.size} 名安卓新用户，比的是首日激活率。`,
      extra: '我们只看第一次使用产品当天有没有激活。这个指标和用户后来有没有继续使用产品，要分开讨论。',
      key: `安卓新用户 · 每组 ${f.size} 人 · 首日`,
      check: '有没有交代平台、样本量和观察周期？',
      metrics: [],
    },
    {
      body: `两组各 ${f.size} 名安卓新用户，${f.count}。`,
      core: `首日激活率，旧版 ${f.beforeRate}，新版 ${f.afterRate}，新版${f.difference}。`,
      extra: `两组各有 ${f.size} 人。旧版有 ${f.before} 人激活，新版有 ${f.after} 人。换成人数来看，${f.count}。因为两组的样本量一样，我们可以直接对照激活人数。下一轮如果流量不同，就需要看各自的激活比例。这里还有一个边界，数据只覆盖首日，是否会持续还需要验证。`,
      key: `各 ${f.size} 人 · ${f.beforeRate} → ${f.afterRate} · ${f.difference}`,
      check: '能说明两个比例的分母和差值单位吗？',
      metrics: [
        { label: '旧版', value: f.beforeRate, detail: `${f.before} 人激活` },
        { label: '新版', value: f.afterRate, detail: `${f.after} 人激活` },
      ],
    },
    {
      body: row.point,
      core: '试验只覆盖安卓新用户。iOS 的效果还要单独验证，首日激活也不能代表长期留存。',
      extra: '所以这次评审只讨论安卓新用户是否扩大试点。其他平台和更长周期的效果需要新的证据。',
      key: '仅安卓 · iOS 未验证 · 留存未知',
      check: '有没有把未验证的效果当成已知结论？',
      metrics: [],
    },
    {
      body: row.point,
      core: '建议把新版开放给 20% 的安卓新用户，观察 7 天后复盘。今天请大家确认试点范围。',
      extra: '到时候再对照新旧版的激活人数和激活率，决定是否继续扩大范围。这个比例仍在申请中。',
      key: '申请 20% 流量 · 7 天后复盘',
      check: '有没有说出待批准的比例和复盘时间？',
      metrics: [],
    },
  ]
  return drafts[index]
}

const shorten = (value: string, max: number) => {
  if (value.length <= max) return value
  const end = value
    .slice(0, max - 1)
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/\d+[.,]?\d*$/, '')
  return `${end.trimEnd()}…`
}
const sentence = (text: string) => (/[？?。！!…]$/.test(text) ? text : text + '。')
const singleLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const planRow = (kind: Kind, title: string, point: string, source: number[], weight: number): Plan => ({
  kind,
  title: shorten(title, 36),
  point: shorten(point, 120),
  weight,
  source,
  sec: weight * 10,
})

const angles = [
  ['背景', '目前的做法是什么，哪些地方值得重新考虑？'],
  ['核心问题', '这件事影响谁？最需要解决的具体问题是什么？'],
  ['关键依据', '哪一项数据或案例最能支撑结论？请补充来源、范围和时间。'],
  ['可行路径', '哪些做法值得尝试？如何以最小范围检验效果？'],
  ['方案取舍', '不同选择各有什么代价，优先考虑哪些条件？'],
  ['实施条件', '推进计划还需要什么资源和协作？'],
  ['风险与边界', '在哪些条件下结论可能不成立？'],
  ['验证方式', '如何判断措施有效？需要记录哪些结果？'],
  ['待确认事项', '哪些信息仍不确定，需要请谁核实？'],
  ['复盘安排', '哪些信号出现后需要重新评估？'],
]

/** Only display labelled comparisons we can extract verbatim from the approved point. */
function pairedRates(point: string): Metric[] {
  const rate = /[−-]?\d+(?:\.\d+)?\s*[%％]/g
  const values = point.match(rate)
  if (values?.length !== 2 || values.some((v) => v.length > 16)) return []
  const [left, between] = point.split(rate).map((s) => s.trim())
  const labels = [left, between].map((s) => s.replace(/^[，、,]\s*|[：:]$/g, '').trim())
  if (/[由从]$/.test(left) && /^(?:升|降|增|减|提高|提升|下降|降低|上升)?(?:到|至|→)$/.test(between)) {
    labels[0] = '原值'
    labels[1] = /目标|计划|预期|预计|拟|争取/.test(point) ? '目标值' : '对比值'
  } else if (!/^[，、,]/.test(between) || labels.some((l) => !l || l.length > 16 || /[。！？，；]/.test(l)))
    return []
  return values.map((value, i) => ({ value, label: labels[i], detail: '' }))
}

function fromMaterial(text: string, source: number[], i: number, count: number): Plan {
  const match = /^(.{1,28}?)(?<!\d)[：:](?!\/\/)\s*(.+)$/.exec(text)
  const title = match?.[1] ?? text.split(/[。！？；，]|[从由](?=\s*\d)/, 1)[0]
  const point = match?.[2] ?? text
  const kind: Kind =
    i === 0
      ? 'lead'
      : i === count - 1
        ? 'decision'
        : pairedRates(point).length
          ? 'data'
          : /^(?:先|首先).*(?:然后|再|最后)/.test(point)
            ? 'steps'
            : 'claim'
  return planRow(
    kind,
    title.trim() || text,
    point.trim() || text,
    source,
    kind === 'lead' ? 1 : kind === 'data' ? 5 : 3,
  )
}

/** Purely extractive for user material. Empty slots are questions, never fabricated facts. */
export function localOutline(brief: Brief, lines: string[], requested: number): Plan[] {
  const facts = activation(lines)
  const segments = lines.flatMap((line, i) =>
    line
      .replace(/^#{1,6}\s+|^[-*+]\s+/, '')
      .split(/(?<=[。！？；])\s*|(?<=\.)\s+/)
      .map((text) => ({ source: i + 1, text: text.trim() }))
      .filter((part) => /[\p{L}\p{N}]/u.test(part.text)),
  )
  const count =
    brief.pages === 'auto' && segments.length ? Math.min(requested, segments.length + 2) : requested
  let rows: Plan[]
  if (facts && count <= 5) {
    const all = examplePlan(facts)
    const chosen = count === 3 ? [0, 2, 4] : count === 4 ? [0, 1, 2, 4] : [0, 1, 2, 3, 4]
    rows = chosen.map((i) => all[i])
  } else {
    const topic = shorten(singleLine(brief.title || segments[0]?.text || '本次汇报'), 24)
    const goal = singleLine(brief.goal)
    const filler = count - segments.length
    const start = filler >= 1 ? 1 : 0
    const end = filler >= 2 ? 1 : 0
    const slots = count - start - end
    rows = []
    if (start) rows.push(planRow('lead', topic, goal || `围绕“${topic}”，今天需要回答什么问题？`, [], 1))
    for (let i = 0; i < slots; i++) {
      const n = Math.min(slots, segments.length)
      if (i < n) {
        const parts = segments.slice(
          Math.floor((i * segments.length) / n),
          Math.floor(((i + 1) * segments.length) / n),
        )
        const refs = [...new Set(parts.map((p) => p.source))]
        rows.push(fromMaterial(parts.map((p) => p.text).join(' '), refs, rows.length, count))
      } else {
        const [label, question] = angles[i - n]
        rows.push(planRow('claim', `${topic} · ${label}`, `待补充 · ${question}`, [], 3))
      }
    }
    if (end)
      rows.push(
        planRow(
          'decision',
          '下一步需要确认什么？',
          goal || `待补充 · 关于“${topic}”，希望听众采取什么行动？`,
          [],
          2,
        ),
      )
  }
  if (facts && count === 5 && brief.minutes === 3) return rows
  const total = rows.reduce((a, row) => a + row.sec, 0)
  const budget = spoken(brief.minutes, count)
  return rows.map((row) => ({ ...row, sec: Math.max(minSec, Math.round((budget * row.sec) / total)) }))
}

export function localContent(row: Outline, facts: ReturnType<typeof activation>): Copy & { id: string } {
  if (facts) {
    const index = examplePlan(facts).findIndex(
      (plan) =>
        plan.point === row.point && plan.kind === row.kind && plan.source.join() === row.source.join(),
    )
    if (index >= 0) return { id: row.id, ...exampleCopy(index, facts, row) }
  }
  const short = ['lead', 'decision', 'data'].includes(row.kind)
  let body = shorten(row.point, short ? 60 : 100)
  if (row.kind === 'steps') body = body.replace(/，(?=然后|最后|再)/, '\n').replace(/，(?=最后)/, '\n')
  const prompts: Record<Kind, string> = {
    lead: '有没有说清这次汇报要解决什么问题？',
    data: '数字、单位和对比基准都说清了吗？',
    claim: '能用自己的话讲清论点和依据吗？',
    steps: '步骤顺序和完成条件都说清了吗？',
    decision: '希望听众采取的下一步行动是什么？',
  }
  const question = row.point.startsWith('待补充')
  const point = sentence(row.point.replace(/^待补充\s*·\s*/, ''))
  const [main, ...more] = point.split(/(?<=[。！？])\s*/)
  const metrics = row.kind === 'data' ? pairedRates(row.point) : []
  return {
    id: row.id,
    body,
    core: question ? `关于“${row.title}”，还需要回答一个问题。${point}` : main,
    extra: question ? '' : more.join(''),
    key: shorten(row.title + ' · ' + point.replace(/[。！？]$/, ''), 100),
    check: question ? '上台前能补充一个可核实的例子吗？' : prompts[row.kind],
    metrics,
  }
}
