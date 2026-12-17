import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Focus,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { SlideView } from './SlideView'
import { fmt, estimate, speech } from './lib/timing'
import { checkPointUnits, reviewTrial, type Feedback } from './lib/training'
import type { Slide, Theme, Completion } from './lib/types'
import type { TrialClip } from './lib/microphone'
import './lib/microphone.js'
import './training.css'

type TrainingProps = {
  slides: Slide[]
  theme: Theme | null
  startIndex: number
  full: boolean
  minutes: number
  online: boolean
  rounds: number
  onClose: (at: number) => void
  onRecord: (index: number, seconds: number) => void
  onApply: (index: number, patch: Partial<Slide>) => void
  onSettings: () => void
  transcribe: (blob: Blob, seconds: number) => Promise<string>
  complete: Completion
}

type Entry = {
  index: number
  exact: number
  seconds: number
  clip?: TrialClip
  text: string
  source?: string
  transcript?: string
  cache?: { online: boolean; text: string; feedback: Feedback }
}
type Stage = 'prepare' | 'running' | 'finishing' | 'summary' | 'page' | 'input' | 'result'
type Mode = '关键词' | '逐字稿' | '脱稿'
const failure = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请稍后重试。')
const number = (i: number) => String(i + 1).padStart(2, '0')

// Accumulate completed spans instead of counting interval ticks. Background
// throttling and pauses must not distort the actual time spent on a page.
function Rehearsal({
  slides,
  theme,
  full,
  minutes,
  first,
  recording,
  onRecord,
  onEnd,
}: Pick<TrainingProps, 'slides' | 'theme' | 'full' | 'minutes' | 'onRecord'> & {
  first: number
  recording: boolean
  onEnd: (entries: Entry[]) => void
}) {
  const [index, setIndex] = useState(first)
  const [mode, setMode] = useState<Mode>('关键词')
  const [paused, setPaused] = useState(false)
  const [now, setNow] = useState(() => performance.now())
  const stage = useRef<HTMLDivElement>(null)
  const started = useRef(now)
  const accumulated = useRef(0)
  const records = useRef<Entry[]>([])
  const finished = useRef(false)
  const page = slides[index]
  const more = full && index < slides.length - 1
  const mic = window.trialMic

  useEffect(() => {
    stage.current?.focus()
  }, [])
  useEffect(() => {
    if (paused) return
    const timer = window.setInterval(() => setNow(performance.now()), 150)
    return () => window.clearInterval(timer)
  }, [paused])

  const elapsed = (at: number) => accumulated.current + (paused ? 0 : (at - started.current) / 1000)
  const current = elapsed(now)
  const left = page.sec - Math.floor(current)
  const total = current + records.current.reduce((n, r) => n + r.exact, 0)
  const totalLeft = minutes * 60 - Math.floor(total)

  function toggle() {
    const at = performance.now()
    accumulated.current = elapsed(at)
    started.current = at
    if (recording) mic.pause(!paused)
    setNow(at)
    setPaused(!paused)
  }

  function advance(end: boolean) {
    if (finished.current || records.current.at(-1)?.index === index) return
    const at = performance.now()
    const exact = elapsed(at)
    const seconds = Math.round(exact)
    records.current.push({ index, seconds, exact, text: '' })
    onRecord(index, seconds)
    if (end || !more) {
      finished.current = true
      onEnd(records.current)
      return
    }
    if (recording) mic.begin(index + 1)
    started.current = at
    accumulated.current = 0
    setNow(at)
    setPaused(false)
    setIndex(index + 1)
  }

  return (
    <div
      className="tr-stage"
      onKeyDown={(e) => {
        if (e.repeat) return
        if (e.key === 'Escape') {
          e.preventDefault()
          advance(true)
        }
        if (e.key === 'ArrowRight' && more && !paused) {
          e.preventDefault()
          advance(false)
        }
        if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault()
          toggle()
        }
      }}
      tabIndex={-1}
      ref={stage}
    >
      <header className="tr-toolbar">
        <strong>
          {full ? '全稿试讲' : '单页试讲'}{' '}
          <span>
            {number(index)} / {slides.length}
          </span>
        </strong>
        {recording && (
          <span className="tr-mic" data-live={mic.active && !paused}>
            <Mic size={15} />
            {mic.active ? (paused ? '录音暂停' : '录音中') : '录音中断'}
          </span>
        )}
        {full && (
          <span className="tr-total" data-over={totalLeft < 0}>
            全场{totalLeft < 0 ? '已超' : '剩余'} {fmt(Math.abs(totalLeft))}
          </span>
        )}
        <button className="tr-end" onClick={() => advance(true)}>
          <Square size={14} />
          结束试讲
        </button>
      </header>
      <div className="tr-scene">
        <div className="tr-screen">
          <SlideView page={page} index={index} total={slides.length} theme={theme} />
        </div>
        <aside className="tr-notes">
          <div className="tr-clock" data-over={left < 0}>
            <span>{paused ? '已暂停' : left < 0 ? '本页已超时' : '本页剩余'}</span>
            <strong>
              {left < 0 ? '+' : ''}
              {fmt(Math.abs(left))}
            </strong>
            <span>目标 {page.sec} 秒</span>
          </div>
          <div className="tr-meter">
            <span
              style={{ width: Math.min(100, (current / Math.max(1, page.sec)) * 100) + '%' }}
              data-over={left < 0}
            />
          </div>
          <div className="tr-modes" aria-label="讲稿提示">
            {(['关键词', '逐字稿', '脱稿'] as const).map((m) => (
              <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m}
              </button>
            ))}
          </div>
          <p key={index + mode} className="tr-script" data-mode={mode}>
            {mode === '脱稿' ? '提示已隐藏' : mode === '关键词' ? page.key : speech(page)}
          </p>
          {recording && mic.warning && <span className="tr-warning">{mic.warning}</span>}
        </aside>
      </div>
      <footer className="tr-controls">
        <button className="tr-toggle" onClick={toggle}>
          {paused ? <Play size={17} /> : <Pause size={17} />}
          {paused ? '继续' : '暂停'}
        </button>
        <button className="tr-action" disabled={paused && more} onClick={() => advance(false)}>
          {more ? '下一页' : '完成试讲'}
          <ArrowRight size={18} />
        </button>
      </footer>
    </div>
  )
}

export default function Training(props: TrainingProps) {
  const { online, rounds, theme, onClose, onApply, onSettings, onRecord, complete, transcribe } = props
  const [slides] = useState(() => structuredClone(props.slides))
  const [full, setFull] = useState(props.full)
  const [first, setFirst] = useState(full ? 0 : props.startIndex)
  const [stage, setStage] = useState<Stage>('prepare')
  const [recording, setRecording] = useState(false)
  const [entries, setEntries] = useState<Entry[]>([])
  const [selected, setSelected] = useState(0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const serial = useRef(0)
  const waiting = useRef(false)
  const mic = window.trialMic
  const entry = entries[selected] as Entry | undefined
  const index = entry?.index ?? first
  const page = slides[index]
  const gap = (entry?.seconds ?? 0) - page.sec
  const text = entry?.text.trim() ?? ''
  const cached =
    entry?.cache?.online === online && entry.cache.text === text ? entry.cache.feedback : undefined
  const units = online && cached && !cached.issue.includes('百分点') && checkPointUnits(page, text)
  const stale = JSON.stringify(props.slides[index]) !== JSON.stringify(page)
  const canSend = rounds > 0 && !busy && !stale
  const maxRounds = Math.max(0, Math.min(2, rounds))
  const changed = (patch: Partial<Entry>) =>
    setEntries((items) => items.map((v, i) => (i === selected ? { ...v, ...patch } : v)))

  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    function clear() {
      serial.current++
      waiting.current = false
      mic.clear()
    }
    function onLeave() {
      clear()
      setEntries([])
      setBusy('')
      setStage('prepare')
      setRecording(false)
    }
    window.addEventListener('pagehide', onLeave)
    return () => {
      window.removeEventListener('pagehide', onLeave)
      clear()
      dialog.close()
    }
  }, [mic])

  useEffect(() => {
    if (stage !== 'running') {
      modal.current?.scrollTo(0, 0)
      modal.current?.querySelector<HTMLElement>('.tr-head h2')?.focus()
    }
  }, [stage, selected])

  function go(next: Stage) {
    setMessage('')
    setStage(next)
  }
  function stop() {
    serial.current++
    waiting.current = false
    setBusy('')
    setMessage(online ? '已停止后续处理。已发出的请求可能产生费用。' : '已停止，原稿已保留。')
  }
  function close(at = index) {
    stop()
    mic.clear()
    onClose(at)
  }
  function retry(all: boolean) {
    mic.clear()
    setFull(all)
    setFirst(all ? 0 : index)
    setSelected(0)
    setEntries([])
    setRecording(false)
    go('prepare')
  }

  async function start(withMic: boolean) {
    if (waiting.current) return
    waiting.current = true
    setMessage('')
    const id = ++serial.current
    if (withMic) {
      setBusy('等待麦克风授权…')
      try {
        await mic.open()
        if (id !== serial.current) return
        mic.begin(first)
      } catch (error) {
        if (id !== serial.current) return
        mic.clear()
        waiting.current = false
        setBusy('')
        setMessage(failure(error))
        return
      }
    }
    waiting.current = false
    setRecording(withMic)
    setBusy('')
    go('running')
  }

  async function finish(records: Entry[]) {
    const id = ++serial.current
    go('finishing')
    const clips = recording ? await mic.finish().catch(() => []) : []
    if (id !== serial.current) return
    const rows = records.map((row) => {
      const clip = clips.find((c) => c.i === row.index)
      return { ...row, clip, text: clip?.text ?? '', source: clip?.text ? '本机转写' : undefined }
    })
    const over = (row: Entry) => row.seconds - slides[row.index].sec
    const worst = rows.reduce((best, row, i) => (over(row) > over(rows[best]) ? i : best), 0)
    setSelected(worst)
    setEntries(rows)
    go(full ? 'summary' : 'page')
  }

  function discard() {
    mic.discard(index)
    changed({ clip: undefined, text: '', source: undefined, transcript: undefined, cache: undefined })
    setMessage('已删除本页录音、原话和建议。')
  }

  async function request(kind: 'audio' | 'feedback') {
    if (!entry || waiting.current || !canSend) return
    const id = ++serial.current
    const stopped = () => id !== serial.current
    waiting.current = true
    setMessage('')
    try {
      if (kind === 'audio') {
        if (!online || !entry.clip?.url) return
        setBusy('正在转写本页录音…')
        const result = await transcribe(entry.clip.blob, Math.ceil(entry.exact))
        if (stopped()) return
        if (!result.trim()) throw Error('没有识别出原话，请回听并手动补充。')
        changed({ text: result.trim(), transcript: result.trim(), source: 'Anna 转写' })
      } else {
        const feedback = await reviewTrial({
          page,
          seconds: entry.seconds,
          text,
          online,
          rounds,
          stopped,
          complete,
          onRound: (round) => setBusy(online ? '正在核对原话 · 第 ' + round + ' 轮' : '正在检查本页…'),
        })
        if (stopped()) return
        changed({ cache: { text, feedback, online } })
        go('result')
      }
    } catch (error) {
      if (!stopped()) setMessage(failure(error))
    } finally {
      if (!stopped()) {
        waiting.current = false
        setBusy('')
      }
    }
  }

  const labels = {
    prepare: full ? '全稿试讲' : '试讲第 ' + (index + 1) + ' 页',
    running: '试讲中',
    finishing: '试讲结束',
    summary: entries.length === slides.length ? '全稿试讲结束' : '本次练到第 ' + entries.length + ' 页',
    page: '第 ' + (index + 1) + ' 页 · 试讲结束',
    input: '深度优化 · 核对原话',
    result: '第 ' + (index + 1) + ' 页 · 复练建议',
  }
  const settings = (
    <div className="tr-line">
      <button className="tr-link" onClick={onSettings} disabled={!!busy}>
        <SlidersHorizontal size={15} />
        预算设置
      </button>
      <span>{online ? 'Anna · 最多 ' + maxRounds + ' 轮复盘' : '本地规则预览 · 不消耗 Anna 额度'}</span>
    </div>
  )
  const player = entry?.clip?.url && (
    <div className="tr-player">
      <div className="tr-line">
        <strong>本页录音</strong>
        <button className="tr-link" disabled={!!busy} onClick={discard}>
          <Trash2 size={14} />
          删除录音与原话
        </button>
      </div>
      <audio key={entry.clip.url} controls preload="metadata" src={entry.clip.url} />
    </div>
  )
  const cleanupNote = '离开复盘或重新试讲会清除本轮录音和原话。'
  const pending = !!busy
  const trialTime = Math.round(entries.reduce((s, r) => s + r.exact, 0))
  return (
    <dialog
      className={'tr-dialog' + (stage === 'running' ? ' tr-live' : '')}
      ref={modal}
      aria-label={labels[stage]}
      onCancel={(e) => {
        e.preventDefault()
        if (stage !== 'running') close(stage === 'prepare' ? props.startIndex : index)
      }}
    >
      {stage === 'running' ? (
        <Rehearsal
          slides={slides}
          theme={theme}
          first={first}
          minutes={props.minutes}
          full={full}
          recording={recording}
          onRecord={onRecord}
          onEnd={finish}
        />
      ) : (
        <div className="tr-body">
          <header className="tr-head">
            <h2 tabIndex={-1}>{labels[stage]}</h2>
            <button
              aria-label="关闭试讲"
              className="tr-close"
              onClick={() => close(stage === 'prepare' ? props.startIndex : index)}
            >
              <X size={19} />
            </button>
          </header>
          {stage === 'prepare' && (
            <>
              <p>
                {full
                  ? '从第 1 页开始 · ' + slides.length + ' 页 · ' + props.minutes + ' 分钟'
                  : page.title + ' · 目标 ' + page.sec + ' 秒'}
              </p>
              <button className="tr-choice" disabled={pending} onClick={() => start(false)}>
                <Clock3 />
                <span>
                  <strong>仅计时</strong>不使用麦克风。讲完可手动填写原话。
                </span>
                <ChevronRight />
              </button>
              <button className="tr-choice" disabled={pending} onClick={() => start(true)}>
                <Mic />
                <span>
                  <strong>录音试讲</strong>按页录音，讲完可回听。设备支持时在本机转写中文。
                </span>
                <ChevronRight />
              </button>
              <p className="tr-note">
                {cleanupNote}
                {online ? '只有你主动选择在线转写时才发送本页音频。' : '录音和转写均留在本机。'}
              </p>
              {settings}
            </>
          )}
          {stage === 'finishing' && <p role="status">正在整理本机录音…</p>}
          {stage === 'summary' && (
            <>
              <p>
                本轮用时 <b>{fmt(trialTime)}</b>　
                {entries.length === slides.length
                  ? '整场限时 ' + fmt(props.minutes * 60)
                  : '只统计已试讲页面'}
              </p>
              <div className="tr-list">
                {entries.map((row, i) => {
                  const slide = slides[row.index]
                  const late = row.seconds - slide.sec
                  return (
                    <button
                      key={slide.id}
                      onClick={() => {
                        setSelected(i)
                        go('page')
                      }}
                    >
                      <span>{number(row.index)}</span>
                      <b>{slide.title}</b>
                      <time>
                        {row.seconds} / {slide.sec} 秒
                      </time>
                      <span data-over={late > 0}>{late > 0 ? '超 ' + late + ' 秒' : '复盘'}</span>
                      <ChevronRight size={15} />
                    </button>
                  )
                })}
              </div>
              <p className="tr-note">
                选择一页{recording && '回听并'}复盘。{cleanupNote}
              </p>
              <footer className="tr-foot">
                <button className="tr-link" onClick={() => close()}>
                  返回编辑
                </button>
                <button className="tr-secondary" onClick={() => retry(true)}>
                  <RotateCcw size={15} />
                  再练全稿
                </button>
                <button className="tr-action" onClick={() => go('page')}>
                  复盘第 {index + 1} 页<ArrowRight size={16} />
                </button>
              </footer>
            </>
          )}
          {entry && stage === 'page' && (
            <>
              <p>{page.title}</p>
              <div className="tr-stats">
                <div>
                  目标<b>{page.sec} 秒</b>
                </div>
                <div>
                  实测<b>{entry.seconds} 秒</b>
                </div>
                <div data-over={gap > 0}>
                  {gap > 0 ? '超时' : '余量'}
                  <b>{Math.abs(gap)} 秒</b>
                </div>
              </div>
              {player}
              {recording && mic.warning && <p className="tr-note">{mic.warning}</p>}
              <button className="tr-choice tr-focus" onClick={() => go('input')}>
                <Focus />
                <span>
                  <strong>深度优化</strong>对照你的原话和本页讲稿，找出最值得改的一处。
                </span>
                <ChevronRight />
              </button>
              <div className="tr-check">
                <strong>回想一下</strong>
                <p>{page.check || '有没有讲清这一页的结论？'}</p>
              </div>
              <footer className="tr-foot">
                {full && (
                  <button className="tr-link" onClick={() => go('summary')}>
                    <ChevronLeft size={16} />
                    全稿记录
                  </button>
                )}
                <button className="tr-secondary" onClick={() => retry(false)}>
                  <RotateCcw size={15} />
                  再练本页
                </button>
                <button className="tr-action" onClick={() => close()}>
                  返回编辑
                  <ArrowRight size={16} />
                </button>
              </footer>
            </>
          )}
          {entry && stage === 'input' && (
            <>
              <p>
                第 {index + 1} 页 · {page.title}　{entry.seconds} / {page.sec} 秒
              </p>
              {player}
              {entry.clip?.url && entry.transcript && !text && (
                <button
                  className="tr-link"
                  onClick={() => {
                    changed({ text: entry.transcript, source: 'Anna 转写' })
                    setMessage('')
                  }}
                >
                  恢复本轮转写 · 无需重新发送
                </button>
              )}
              {entry.clip?.url && online && !entry.transcript && !text && (
                <div className="tr-send">
                  <p className="tr-note">
                    可自行听写，或将本页约 {Math.ceil(entry.exact)} 秒录音发送给 Anna，按时长计费。
                  </p>
                  <button className="tr-secondary" disabled={!canSend} onClick={() => request('audio')}>
                    发送本页录音给 Anna 转写
                  </button>
                </div>
              )}
              <label className="tr-field">
                <span>
                  刚才是怎么讲的？
                  <small>
                    {entry.source || '手动补充'}　{text.length} / 2400
                  </small>
                </span>
                <textarea
                  rows={5}
                  value={entry.text}
                  disabled={pending}
                  maxLength={Math.max(2400, entry.text.length)}
                  onChange={(e) => {
                    changed({ text: e.target.value, source: '手动核对' })
                    setMessage('')
                  }}
                  placeholder="填入你实际说过的一两句话。转写有误时，请先修正数字和单位。"
                />
              </label>
              <p className="tr-note">
                {cached
                  ? '原话没有变化，可直接查看本轮建议。'
                  : online
                    ? '确认后仅向 Anna 发送本页内容、目标与实测时间、核对后的原话。按文字用量计费，' +
                      (maxRounds === 2 ? '仅在数字或时长等校验未通过时追加一轮。' : '最多一轮。')
                    : '本地规则将检查用时、关键词和部分数字单位。仅模拟记账，结果不代表 Anna 的分析。'}
              </p>
              {settings}
              {!maxRounds && !cached && <p className="tr-error">复盘轮数设为 0，可在预算设置中调整。</p>}
              {text.length > 2400 && <p className="tr-error">原话过长，请保留 2400 字以内的关键片段。</p>}
              {!pending && (
                <footer className="tr-foot">
                  <button className="tr-link" onClick={() => go('page')}>
                    <ChevronLeft size={16} />
                    返回记录
                  </button>
                  <button
                    className="tr-action"
                    disabled={!text || text.length > 2400 || (!cached && !canSend)}
                    onClick={() => (cached ? go('result') : request('feedback'))}
                  >
                    {cached ? '查看本轮建议' : online ? '确认并发送给 Anna' : '确认并本地分析'}
                    <ArrowRight size={16} />
                  </button>
                </footer>
              )}
            </>
          )}
          {stage === 'result' && cached && (
            <>
              <p className="tr-note">
                {online ? 'Anna 复盘' : '本地规则预览'} · 实测 {entry?.seconds} 秒 / 目标 {page.sec} 秒
              </p>
              <div className="tr-check">
                <strong>你说了</strong>
                <p>“{cached.quote}”</p>
              </div>
              {units && (
                <p className="tr-diagnosis">
                  <strong>本地单位核对</strong>　你说了“{units.quote}”。如果讲的是两个比例的差值，请用“
                  {units.unit}”。
                </p>
              )}
              <p className="tr-diagnosis">{cached.issue}</p>
              {cached.patch ? (
                <>
                  <div className="tr-comparison">
                    {[page, { ...page, ...cached.patch }].map((item, i) => (
                      <div key={i}>
                        <strong>
                          {i ? '建议稿' : '当前稿'} · 约 {estimate(speech(item))} 秒
                        </strong>
                        <p>{speech(item)}</p>
                        <small>提示　{item.key}</small>
                      </div>
                    ))}
                  </div>
                  <p className="tr-note">
                    请核对事实和单位。应用后只更新本页讲稿与关键词，页面和时间分配保持不变。
                  </p>
                </>
              ) : (
                <p className="tr-note">没有需要应用的改动。原稿已保留。</p>
              )}
              <div className="tr-drill">
                <strong>下一遍这样练</strong>
                <p>{cached.drill}</p>
              </div>
              <footer className="tr-foot">
                <button className="tr-link" onClick={() => go('input')}>
                  <ChevronLeft size={16} />
                  核对原话
                </button>
                <button className="tr-secondary" onClick={() => retry(false)}>
                  再练本页
                </button>
                {cached.patch ? (
                  <button
                    className="tr-action"
                    disabled={stale}
                    onClick={() => {
                      if (!stale && cached.patch) {
                        onApply(index, cached.patch)
                        close()
                      }
                    }}
                  >
                    <Check size={16} />
                    应用到本页
                  </button>
                ) : (
                  <button className="tr-action" onClick={() => close()}>
                    保留原稿
                  </button>
                )}
              </footer>
            </>
          )}
          {stale && (
            <p className="tr-error" role="alert">
              稿件已变化，为避免覆盖修改，请返回编辑后重新试讲。
            </p>
          )}
          {pending && (
            <div className="tr-line" role="status">
              {busy}
              <button
                className="tr-link"
                onClick={() => {
                  if (stage === 'prepare') mic.clear()
                  stop()
                }}
              >
                停止
              </button>
            </div>
          )}
          {message && (
            <p className="tr-error" role="status">
              {message}
            </p>
          )}
        </div>
      )}
    </dialog>
  )
}
