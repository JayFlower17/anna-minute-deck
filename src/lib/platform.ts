import { create } from 'zustand'
import { z } from 'zod'
import type { Completion, Request } from './types'

// The standalone build must never load the SDK, even when embedded in an iframe.
export const online = import.meta.env?.MODE === 'anna'
const ledgerSchema = z.object({
  tokenLimit: z.int().positive(),
  cuLimit: z.number().positive(),
  rounds: z.int().min(1).max(2),
  used: z.int().nonnegative(),
  cu: z.number().nonnegative(),
  outline: z.int().nonnegative(),
  slides: z.int().nonnegative(),
  feedback: z.int().nonnegative(),
  pending: z.boolean(),
  requestId: z.string().optional(),
  model: z.string().optional(),
})
type Ledger = z.infer<typeof ledgerSchema>
type Budget = Ledger & {
  setLimits: (tokenLimit: number, cuLimit: number, rounds: number) => void
  reset: () => void
}
const initial: Ledger = {
  tokenLimit: 30000,
  cuLimit: 10,
  rounds: 1,
  used: 0,
  cu: 0,
  outline: 0,
  slides: 0,
  feedback: 0,
  pending: false,
  requestId: '',
  model: '',
}
const draftKey = 'minute-deck-draft-v1'
const budgetKey = 'minute-deck-ledger-v1'

interface Model {
  modelName: string
  isUserPreferred?: boolean
  isPlatformDefault?: boolean
  pricing: {
    unit: string
    inputCU: number
    outputCU: number
    costMultiplier?: number
    cuPerSecond?: number
    minBilledSeconds?: number
  }
  capabilities?: { contextLength?: number; maxOutputTokens?: number; supportsStructuredOutput?: boolean }
}
interface Host {
  storage: {
    get: (args: { key: string }) => Promise<{ value: unknown; etag?: string; exists?: boolean }>
    set: (args: {
      key: string
      value: unknown
      if_match?: string
    }) => Promise<{ etag?: string; ok?: boolean }>
  }
  llm: {
    catalog: (args: {
      serviceType: 'text' | 'stt'
    }) => Promise<{ models: Model[]; quota: { remainingCU: number } }>
    complete: (
      args: object,
      options?: { timeoutMs: number },
    ) => Promise<{
      content: { text: string }
      stopReason: string
      model: string
      usage?: { totalTokens?: number }
      _meta?: { quotaConsumed?: number }
    }>
  }
  audio: {
    transcribe: (
      args: object,
      options?: { timeoutMs: number },
    ) => Promise<{ text: string; billedCostCU: number }>
  }
}
let connection: Promise<Host> | undefined
async function host(): Promise<Host> {
  if (!online || window.parent === window) throw Error('请在 Anna 工作区打开此版本。')
  const sdk = '/static/anna-apps/_sdk/latest/index.js'
  return (connection ??= import(/* @vite-ignore */ sdk).then((m) => m.AnnaAppRuntime.connect()))
}

// Separate keys keep usage independent of document undo and large theme assets.
// APS uses exists / etag. The CLI's per-window runtime_state instead permits
// {value} and {ok: true}. Limit this weaker fallback to the local harness.
export function storageAdapter(connect: () => Promise<Host['storage']>, local: boolean) {
  const versions = new Map<string, { etag?: string; value: unknown }>()
  let saved = Promise.resolve()
  async function current(key: string) {
    const item = await (await connect()).get({ key })
    const exists = item.exists ?? item.value != null
    if (exists && !item.etag && !local) throw Error('当前存储不支持版本校验，已停止写入。')
    return { etag: item.etag, value: exists ? item.value : null }
  }
  async function readKey(key: string) {
    const version = await current(key)
    versions.set(key, version)
    return version.value
  }
  function writeKey(key: string, value: unknown): Promise<void> {
    const work = saved.then(async () => {
      const previous = versions.get(key)
      if (!previous) throw Error('请重新打开项目后再保存。')
      if (!previous.etag && JSON.stringify((await current(key)).value) !== JSON.stringify(previous.value))
        throw Error('已有其他窗口修改了项目，请重新打开。')
      const result = await (
        await connect()
      ).set({ key, value, ...(previous.etag ? { if_match: previous.etag } : {}) })
      if (result.etag) versions.set(key, { etag: result.etag, value })
      else if (local && result.ok) versions.set(key, await current(key))
      else throw Error('保存结果缺少版本信息，请重新打开项目。')
    })
    saved = work.catch(() => {})
    return work
  }
  return { readKey, writeKey }
}
const { readKey, writeKey } = storageAdapter(
  async () => {
    // Anna namespaces are RPC proxies. Returning one from an async function
    // would ask the SDK to dispatch "storage.then" with two JS callbacks.
    const runtime = await host()
    return {
      get: (args) => runtime.storage.get(args),
      set: (args) => runtime.storage.set(args),
    }
  },
  typeof location !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname),
)

const unknownCost = '上次请求的费用尚未核实，已暂停继续调用。可继续手动编辑或导出。'
function offlineLedger(): Ledger {
  if (online || typeof window === 'undefined') return initial
  try {
    const raw = localStorage.getItem(budgetKey)
    return raw ? ledgerSchema.parse(JSON.parse(raw)) : initial
  } catch {
    return { ...initial, pending: true }
  }
}
let busy = false
function assertIdle() {
  if (busy) throw Error('上一次请求仍在处理中。')
  if (useBudget.getState().pending) throw Error(unknownCost)
}
function commit(next: Ledger) {
  const clean = ledgerSchema.parse(next)
  if (!online && typeof window !== 'undefined') {
    try {
      localStorage.setItem(budgetKey, JSON.stringify(clean))
    } catch {
      throw Error('无法保存项目用量，请检查本地存储。')
    }
  }
  useBudget.setState(clean)
  return clean
}
function configure(ledger: Ledger) {
  assertIdle()
  const next = commit(ledger)
  if (online) void writeKey(budgetKey, next).catch(() => useBudget.setState({ pending: true }))
}
export const useBudget = create<Budget>(() => ({
  ...offlineLedger(),
  setLimits(tokenLimit, cuLimit, rounds) {
    if (
      !Number.isSafeInteger(tokenLimit) ||
      tokenLimit <= 0 ||
      !(cuLimit > 0 && Number.isFinite(cuLimit)) ||
      ![1, 2].includes(rounds)
    )
      throw Error('请填写正整数 Token、正数 CU，并选择 1 或 2 轮。')
    configure({ ...useBudget.getState(), tokenLimit, cuLimit, rounds })
  },
  reset() {
    const { tokenLimit, cuLimit, rounds } = useBudget.getState()
    configure({ ...initial, tokenLimit, cuLimit, rounds })
  },
}))
export async function loadDraft(): Promise<string | null> {
  if (!online) return localStorage.getItem(draftKey)
  const [data, history] = await Promise.all([readKey(draftKey), readKey(budgetKey)])
  if (history !== null) useBudget.setState(ledgerSchema.parse(history))
  if (data !== null && typeof data !== 'string') throw Error('此草稿的格式无法识别。')
  return data
}
export async function saveDraft(data: string): Promise<void> {
  if (online) return writeKey(draftKey, data)
  localStorage.setItem(draftKey, data)
}

type Stage = Request['stage'] | 'audio'
function check(tokens: number, cu: number, remaining = Infinity) {
  const b = useBudget.getState()
  if (!Number.isSafeInteger(tokens) || tokens < 0 || !Number.isFinite(cu) || cu < 0)
    throw Error('无法估算用量。')
  if (tokens + b.used > b.tokenLimit) throw Error('本次预计超出文字 Token 预算，请精简内容或调整预算。')
  if (cu + b.cu > b.cuLimit + 1e-9) throw Error('本次预计超出项目 CU 预算，请调整预算。')
  if (!(remaining >= cu)) throw Error('Anna 可用额度不足，已停止请求。')
}
function count(ledger: Ledger, stage: Stage) {
  return stage === 'audio' ? ledger : { ...ledger, [stage]: ledger[stage] + 1 }
}
export function mockCharge(stage: Request['stage'], tokens: number): void {
  if (online) throw Error('正式版本不接受模拟记账。')
  assertIdle()
  const billed = tokens / 9000
  check(tokens, billed)
  const b = useBudget.getState()
  commit({ ...count(b, stage), used: b.used + tokens, cu: +(b.cu + billed).toFixed(8) })
}

export function lowCostModel(models: Model[]) {
  const choices = models.filter((m) => {
    const p = m.pricing
    return (
      !!m.modelName &&
      p?.unit === 'per_million_tokens' &&
      Number.isFinite(p.inputCU) &&
      p.inputCU >= 0 &&
      Number.isFinite(p.outputCU) &&
      p.outputCU >= 0 &&
      (m.capabilities?.maxOutputTokens ?? 8192) >= 2048 &&
      !/embedding|rerank|reasoner|thinking|preview-image|audio|moderation|translat(e|ion)/i.test(m.modelName)
    )
  })
  const score = (m: Model) => m.pricing.inputCU * 2 + m.pricing.outputCU
  choices.sort((a, b) => score(a) - score(b))
  if (!choices.length) return
  const pool = choices.filter((m) => score(m) <= score(choices[0]) * 2.5)
  return (
    pool.find(
      (m) => /qwen|deepseek|gemini.*flash/i.test(m.modelName) && m.capabilities?.supportsStructuredOutput,
    ) ??
    pool.find((m) => m.capabilities?.supportsStructuredOutput) ??
    choices[0]
  )
}
async function choose(serviceType: 'text' | 'stt') {
  const { models, quota } = await (await host()).llm.catalog({ serviceType })
  const model =
    serviceType === 'text'
      ? lowCostModel(models)
      : (models.find((m) => m.pricing?.unit === 'per_second' && typeof m.pricing.cuPerSecond === 'number') ??
        models.find((m) => m.isUserPreferred) ??
        models.find((m) => m.isPlatformDefault) ??
        models[0])
  if (!model?.modelName || !model.pricing || !Number.isFinite(quota?.remainingCU))
    throw Error('暂时无法确认 Anna 模型、价格或余量，本次未发送。')
  return { model, remaining: quota.remainingCU }
}
// Only request pricing metadata here. No user documents or recordings are sent.
export async function pricingNote(type: 'text' | 'stt') {
  const { model, remaining } = await choose(type)
  const p = model.pricing
  const label = type === 'text' ? '文字（低价优先）' : '转写'
  const rate =
    p.unit === 'per_million_tokens'
      ? '每百万 Token 输入 ' + p.inputCU + ' CU，输出 ' + p.outputCU + ' CU'
      : typeof p.cuPerSecond === 'number'
        ? '每秒 ' + p.cuPerSecond + ' CU'
        : '平台未提供按秒报价，可回听后手动填写原话'
  return (
    label +
    ' · ' +
    model.modelName +
    ' · ' +
    rate +
    (type === 'text' ? '。账户剩余 ' + remaining + ' CU。' : '。')
  )
}
function costText(model: Model, input: number, output: number) {
  const { unit, inputCU, outputCU, costMultiplier = 1 } = model.pricing
  if (
    unit !== 'per_million_tokens' ||
    ![inputCU, outputCU, costMultiplier].every((n) => Number.isFinite(n) && n >= 0)
  )
    throw Error('无法确认文字单价，本次未发送。')
  const caps = model.capabilities
  if (
    (caps?.maxOutputTokens && output > caps.maxOutputTokens) ||
    (caps?.contextLength && input + output > caps.contextLength)
  )
    throw Error('超出当前模型长度限制，请缩短材料或减少页数。')
  return ((input * inputCU + output * outputCU) * Math.max(1, costMultiplier)) / 1e6
}
async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  assertIdle()
  busy = true
  try {
    return await run()
  } finally {
    busy = false
  }
}
type Bill = { tokens?: number; cu?: number; model: string }
async function metered<T>(
  stage: Stage,
  model: string,
  run: () => Promise<T>,
  bill: (response: T) => Bill,
): Promise<T> {
  // Only one outstanding operation is allowed. A durable pending flag reserves
  // ALL remaining budget until billing is known, including after a reload.
  const reservation = ledgerSchema.parse({
    ...count(useBudget.getState(), stage),
    model,
    requestId: crypto.randomUUID(),
    pending: true,
  })
  await writeKey(budgetKey, reservation)
  commit(reservation)
  let response: T
  try {
    response = await run()
  } catch (e) {
    const code = String((e as { code?: unknown })?.code ?? '')
    const denied = [
      'APP_NOT_GRANTED',
      'APP_INVALID_REQUEST',
      'APP_SESSION_REVOKED',
      '-32001',
      '-32004',
      '-32011',
      'AUDIO_TOO_LONG',
      'AUDIO_MODEL_UNAVAILABLE',
      '-32143',
      '-32146',
      'not_implemented',
    ]
    if (denied.includes(code)) {
      const rejected = { ...reservation, pending: false }
      await writeKey(budgetKey, rejected)
      commit(rejected)
      throw Error('Anna 未受理请求（' + code + '）。请检查权限、模型和输入。')
    }
    throw Error(unknownCost + (code ? '（' + code + '）' : ''))
  }
  try {
    const actual = bill(response)
    if (
      actual.tokens === undefined ||
      !Number.isSafeInteger(actual.tokens) ||
      actual.tokens < 0 ||
      actual.cu === undefined ||
      !Number.isFinite(actual.cu) ||
      actual.cu < 0
    )
      return response
    const next = {
      ...reservation,
      used: reservation.used + actual.tokens,
      cu: reservation.cu + actual.cu,
      model: actual.model,
      pending: false,
    }
    await writeKey(budgetKey, next)
    commit(next)
    return response
  } catch {
    // The durable reservation remains in place, so the response can still
    // be used manually even if the host could not save a final bill.
    return response
  }
}
export const complete: Completion = async (req) => {
  if (!online) {
    if (req.stage !== 'feedback') throw Error('离线制稿请使用本地生成器。')
    mockCharge('feedback', 900)
    return ''
  }
  return exclusive(async () => {
    const service = await host()
    const { model, remaining } = await choose('text')
    const input = new TextEncoder().encode(req.system + req.prompt).length + 256
    check(input + req.maxTokens, costText(model, input, req.maxTokens), remaining)
    const response = await metered(
      req.stage,
      model.modelName,
      () =>
        service.llm.complete(
          {
            systemPrompt: req.system,
            messages: [{ role: 'user', content: { type: 'text', text: req.prompt } }],
            maxTokens: req.maxTokens,
            temperature: 0.3,
            thinking: false,
            modelPreferences: { hints: [{ name: model.modelName }] },
          },
          { timeoutMs: 130000 },
        ),
      (r) => ({ tokens: r.usage?.totalTokens, cu: r._meta?.quotaConsumed, model: r.model }),
    )
    if (response.stopReason === 'maxTokens')
      throw Error('已达本次生成上限，返回不完整。请减少页数或缩短材料。')
    if (response.stopReason !== 'endTurn' || !response.content?.text?.trim())
      throw Error('未收到可用文本，请检查材料。')
    return response.content.text
  })
}

export async function transcribe(blob: Blob, seconds: number): Promise<string> {
  if (!online) throw Error('本地试用不上传录音，请手动填写原话。')
  if (!(seconds > 0 && seconds <= 600) || !blob.size || blob.size > 10_000_000)
    throw Error('请选择 10 分钟、10 MB 内的有效录音。')
  const subtype = blob.type.split(/[;/]/)[1]
  const format = subtype === 'mp4' ? 'm4a' : subtype === 'mpeg' ? 'mp3' : subtype
  if (!['webm', 'ogg', 'm4a', 'mp3', 'wav', 'flac'].includes(format))
    throw Error('录音格式不支持，请手动填写原话。')
  return exclusive(async () => {
    const service = await host()
    const [voice, review] = await Promise.all([choose('stt'), choose('text')])
    const { unit, cuPerSecond, minBilledSeconds = 0, costMultiplier = 1 } = voice.model.pricing
    if (unit !== 'per_second' || cuPerSecond === undefined || !(cuPerSecond >= 0))
      throw Error('无法确认转写单价，请手动填写原话。')
    const cost = Math.max(Math.ceil(seconds), minBilledSeconds) * cuPerSecond * Math.max(1, costMultiplier)
    // Reserve room for a short review as well as transcription. The actual
    // transcript receives a new, exact prompt preflight before review.
    const reviewInput = 4096 + Math.ceil(seconds) * 18
    check(
      reviewInput + 1200,
      cost + costText(review.model, reviewInput, 1200),
      Math.min(voice.remaining, review.remaining),
    )
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
    const audioBase64 = btoa(binary)
    const model = voice.model.modelName
    const result = await metered(
      'audio',
      model,
      () => service.audio.transcribe({ audioBase64, format, language: 'zh', model }, { timeoutMs: 130000 }),
      (r) => ({ tokens: 0, cu: r.billedCostCU, model }),
    )
    if (!result.text?.trim()) throw Error('未识别到原话，请手动填写。')
    return result.text
  })
}

// Host >= 1.1.0-beta.97 permits direct blob downloads. No APS file upload,
// presigned URL or extra copy of the user's deck is needed.
export async function download(blob: Blob, name: string): Promise<void> {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  try {
    a.click()
  } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}
