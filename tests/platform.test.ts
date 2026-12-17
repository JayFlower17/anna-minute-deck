import test from 'node:test'
import assert from 'node:assert/strict'
import {
  complete,
  mockCharge,
  online,
  reserveSpeech,
  voiceReservation,
  useBudget,
  saveDraft,
  loadDraft,
  storageAdapter,
  lowCostModel,
} from '../src/lib/platform.ts'

test('从目录选择价格透明的低价文本模型，跳过报价缺失项', () => {
  const pricing = { unit: 'per_million_tokens', inputCU: 100, outputCU: 400 }
  const low = { modelName: 'flash', pricing }
  const high = { modelName: 'other', pricing: { ...pricing, outputCU: 12931 }, isUserPreferred: true }
  const unknown = { modelName: 'no-price', pricing: { ...pricing, inputCU: NaN } }
  assert.equal(lowCostModel([high, unknown, low]), low)
  assert.equal(lowCostModel([unknown]), undefined)
})

test('开发宿主支持仅返回 value 与 ok 的本地存储，缺少 ETag 时不覆盖外部改动', async () => {
  let data: unknown = '旧草稿'
  const connect = async () => ({
    async get() {
      return { value: data }
    },
    async set({ value }: { value: unknown }) {
      data = value
      return { ok: true }
    },
  })
  const local = storageAdapter(connect, true)
  assert.equal(await local.readKey('draft'), '旧草稿')
  await local.writeKey('draft', '新草稿')
  assert.equal(data, '新草稿')
  data = '另一个窗口的内容'
  await assert.rejects(local.writeKey('draft', '覆盖'), /其他窗口/)
  await assert.rejects(storageAdapter(connect, false).readKey('draft'), /版本校验/)
})

test('APS 优先检查 exists，队列按次传递最新版本', async () => {
  const versions: (string | undefined)[] = []
  const aps = storageAdapter(
    async () => ({
      async get() {
        return { exists: false, value: '忽略此占位符' }
      },
      async set({ if_match }) {
        versions.push(if_match)
        return { etag: String(versions.length) }
      },
    }),
    false,
  )
  assert.equal(await aps.readKey('draft'), null)
  await Promise.all([aps.writeKey('draft', 'A'), aps.writeKey('draft', 'B'), aps.writeKey('draft', 'C')])
  assert.deepEqual(versions, [undefined, '1', '2'])
})

test('两阶段和试讲共享预算，修改上限不会退回已用额度', async () => {
  assert.equal(online, false)
  const state = useBudget.getState
  state().reset()
  state().setLimits(2300, 1, 2)
  mockCharge('outline', 500)
  mockCharge('slides', 900)
  await complete({ stage: 'feedback', prompt: '', system: '', maxTokens: 300 })
  const b = state()
  assert.deepEqual([b.outline, b.slides, b.feedback, b.used], [1, 1, 1, 2300])
  assert.throws(() => mockCharge('slides', 1), /Token/)
  state().setLimits(9000, 0.27, 1)
  assert.throws(() => mockCharge('outline', 900), /CU/)
  assert.equal(state().used, 2300)
  assert.equal(state().outline, 1)
  assert.throws(() => state().setLimits(1, 1, 3))
  state().reset()
  assert.equal(state().used, 0)
  assert.equal(state().cuLimit, 0.27)
})

test('未对账时不自动重发，离线录音无上传路径', async () => {
  useBudget.setState({ pending: true })
  try {
    assert.throws(() => mockCharge('slides', 10), /核实/)
    assert.throws(() => useBudget.getState().reset(), /核实/)
    await assert.rejects(reserveSpeech(1), /不上传/)
  } finally {
    useBudget.setState({ pending: false })
  }
})

test('撤回或覆盖草稿不会覆盖用量', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const memory = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} })
  try {
    assert.equal(await loadDraft(), null)
    await saveDraft('{"stage":1}')
    mockCharge('slides', 900)
    await saveDraft('{"stage":0}')
    assert.equal(await loadDraft(), '{"stage":0}')
    assert.equal(memory.size, 2)
    assert.equal(
      [...memory.values()].some((value) => JSON.parse(value).used === 900),
      true,
    )
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
    Reflect.deleteProperty(globalThis, 'window')
  }
})
test('实时转写独立预留秒数，超时长或计费待核对时不再发送', () => {
  const b = { ...useBudget.getState(), voiceLimit: 60, voiceSeconds: 45, pending: false }
  const next = voiceReservation(b, 15)
  assert.equal(next.voiceSeconds, 60)
  assert.equal(next.used, b.used)
  assert.equal(next.cu, b.cu)
  for (const n of [0, 16, NaN, 1.5]) assert.throws(() => voiceReservation(b, n))
  assert.throws(() => voiceReservation({ ...b, pending: true }, 1))
  assert.throws(() => voiceReservation(next, 1))
})
