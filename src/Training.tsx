import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Captions,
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
import { LiveTrial } from './lib/liveTrial'
import { useBudget } from './lib/platform'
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
type Stage = 'prepare' | 'consent' | 'running' | 'finishing' | 'summary' | 'page' | 'input' | 'result'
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
  live,
  onRecord,
  onEnd,
}: Pick<TrainingProps, 'slides' | 'theme' | 'full' | 'minutes' | 'onRecord'> & {
  first: number
  recording: boolean
  live?: LiveTrial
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
    live?.pause(!paused)
    if (recording) mic.pause(!paused)
    setNow(at)
    setPaused(!paused)
  }

  useEffect(() => {
    if (!live || paused) return
    const pauseHidden = () => {
      if (document.hidden && !finished.current) toggle()
    }
    document.addEventListener('visibilitychange', pauseHidden)
    pauseHidden()
    return () => document.removeEventListener('visibilitychange', pauseHidden)
  }, [paused, index, live])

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
    live?.next(index + 1)
    if (recording) mic.begin(index + 1)
    started.current = at
    accumulated.current = 0
    setNow(at)
    setPaused(false)
    setIndex(index + 1)
  }

  return (
    <div
      className={'tr-stage' + (live ? ' tr-with-captions' : '')}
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
      {live && (
        <section className="tr-captions" aria-label="实时字幕">
          <div>
            <span>
              <Captions size={17} />
              {live.active ? (paused ? '转写暂停' : '实时转写') : '转写已停止'}　{Math.ceil(live.sent)} /{' '}
              {live.limit} 秒
            </span>
            {live.active && (
              <button type="button" onClick={() => void live.finish()}>
                停止转写
              </button>
            )}
          </div>
          <p aria-live="polite">
            {live.text(index).slice(-76) ||
              (!live.active
                ? '本页暂无转写，可回听后手动填写。'
                : paused
                  ? '已暂停发送语音'
                  : '请开始讲述，字幕会显示在这里。')}
          </p>
          {live.warning && <small className="tr-warning">{live.warning}</small>}
        </section>
      )}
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
  const { online, rounds, theme, onClose, onApply, onSettings, onRecord, complete } = props
  const [slides] = useState(() => structuredClone(props.slides))
  const [full, setFull] = useState(props.full)
  const [first, setFirst] = useState(full ? 0 : props.startIndex)
  const [stage, setStage] = useState<Stage>('prepare')
  const [recording, setRecording] = useState(false)
  const budget = useBudget()
  const available = Math.max(0, budget.voiceLimit - budget.voiceSeconds)
  const [limit, setLimit] = useState(30)
  const cap = Math.min(available, limit)
  const voice = useRef<LiveTrial | undefined>(undefined)
  const [, redraw] = useState(0)
  const [speechInfo, setSpeechInfo] = useState('')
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
      voice.current?.cancel()
      voice.current = undefined
      mic.clear()
    }
    function onLeave() {
      clear()
      setEntries([])
      setBusy('')
      setStage('prepare')
      setSpeechInfo('')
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
    voice.current?.cancel()
    voice.current = undefined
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
    setSpeechInfo('')
    voice.current?.cancel()
    voice.current = undefined
    mic.clear()
    setFull(all)
    setFirst(all ? 0 : index)
    setSelected(0)
    setEntries([])
    setRecording(false)
    go('prepare')
  }

  async function start(withMic: boolean, live = false) {
    if (waiting.current) return
    waiting.current = true
    setMessage('')
    const id = ++serial.current
    if (withMic) {
      setBusy('等待麦克风授权…')
      try {
        if (live) {
          const instance = new LiveTrial(cap, () => redraw((n) => n + 1))
          voice.current = instance
          await instance.start(first, setBusy)
          if (id !== serial.current) return
        } else {
          await mic.open()
          if (id !== serial.current) return
          mic.begin(first)
        }
      } catch (error) {
        if (id !== serial.current) return
        mic.clear()
        const trial = voice.current
        voice.current = undefined
        if (trial) {
          await trial.finish()
          trial.cancel()
          if (id !== serial.current) return
          setStage('prepare')
        }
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
    const trial = voice.current
    const [clips] = await Promise.all([
      recording ? mic.finish().catch(() => []) : Promise.resolve([] as TrialClip[]),
      trial?.finish(),
    ])
    if (id !== serial.current) return
    const rows = records.map((row) => {
      const clip = clips.find((c) => c.i === row.index)
      const transcript = trial?.finalText(row.index)
      return {
        ...row,
        clip,
        transcript,
        text: transcript || clip?.text || '',
        source: transcript ? 'Anna 实时转写' : clip?.text ? '本机转写' : undefined,
      }
    })
    if (trial) {
      const info = [
        '本轮发送 ' + Number(trial.sent.toFixed(1)) + ' 秒',
        trial.recognized ? '平台识别 ' + Number(trial.recognized.toFixed(1)) + ' 秒' : '',
        trial.warning || (!rows.some((r) => r.transcript) ? '未收到完整原话，请回听后手动补充。' : ''),
      ]
        .filter(Boolean)
        .join(' · ')
      setSpeechInfo(info)
      trial.cancel()
      voice.current = undefined
    }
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

  async function request() {
    if (!entry || waiting.current || !canSend) return
    const id = ++serial.current
    const stopped = () => id !== serial.current
    waiting.current = true
    setMessage('')
    try {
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
    consent: '实时转写',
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
        if (stage !== 'running') close(stage === 'prepare' || stage === 'consent' ? props.startIndex : index)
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
          live={voice.current}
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
              onClick={() => close(stage === 'prepare' || stage === 'consent' ? props.startIndex : index)}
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
              {online && (
                <button
                  className="tr-choice"
                  disabled={pending}
                  onClick={() => {
                    setLimit(30)
                    go('consent')
                  }}
                >
                  <Captions />
                  <span>
                    <strong>实时转写</strong>边讲边看字幕，按页保留原话。由 Anna 按时长计费。
                  </span>
                  <ChevronRight />
                </button>
              )}
              <p className="tr-note">
                {cleanupNote}
                {online ? '只有开启实时转写才会发送语音。' : '录音和转写均留在本机。'}
              </p>
              {settings}
            </>
          )}
          {stage === 'consent' && (
            <>
              <p>
                <strong>
                  {full ? '全稿试讲 · ' + slides.length + ' 页' : '试讲第 ' + (first + 1) + ' 页'}
                </strong>
                <br />
                本机将保留录音，并同步发送语音给 Anna 识别。讲完后可逐页核对，再决定是否发送文字复盘。
              </p>
              <label className="tr-cap">
                本轮最多发送
                <select
                  aria-label="本轮转写上限"
                  value={pending ? voice.current?.limit : cap}
                  disabled={pending || !available}
                  onChange={(e) => setLimit(+e.target.value)}
                >
                  {[
                    ...new Set([
                      10,
                      30,
                      60,
                      120,
                      180,
                      300,
                      600,
                      1200,
                      Math.min(1200, available),
                      pending ? (voice.current?.limit ?? 0) : cap,
                    ]),
                  ]
                    .filter((n) => n <= available || n === voice.current?.limit)
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n} 秒
                      </option>
                    ))}
                </select>
              </label>
              <p className="tr-note">
                按识别时长另计 CU，无法预估确切费用。达到上限或停止转写后，仍可在本机录音。切到后台时会暂停。
              </p>
              {!pending && (
                <div className="tr-line">
                  <span>项目剩余 {available} 秒</span>
                  <button className="tr-link" onClick={onSettings}>
                    预算设置
                  </button>
                </div>
              )}
              {!pending && !available && (
                <p className="tr-error">本项目转写时长已用完，请调整预算或使用录音试讲。</p>
              )}
              {budget.pending && <p className="tr-error">项目有待核对的费用，请选择本机录音或仅计时。</p>}
              <footer className="tr-foot">
                <button className="tr-secondary" disabled={pending} onClick={() => go('prepare')}>
                  返回
                </button>
                <button
                  className="tr-action"
                  disabled={pending || cap <= 0 || budget.pending}
                  onClick={() => start(true, true)}
                >
                  开始实时转写
                </button>
              </footer>
            </>
          )}
          {stage === 'finishing' && (
            <p role="status">{voice.current ? '正在整理最后一句和本机录音…' : '正在整理本机录音…'}</p>
          )}
          {speechInfo && (stage === 'summary' || stage === 'page') && <p className="tr-note">{speechInfo}</p>}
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
              {entry.transcript && (
                <div className="tr-words">
                  <strong>本页转写</strong>
                  <p>{entry.text || '已清空，可在深度优化中重新核对。'}</p>
                </div>
              )}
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
              {entry.transcript && !text && (
                <button
                  className="tr-link"
                  onClick={() => {
                    changed({ text: entry.transcript, source: 'Anna 实时转写' })
                    setMessage('')
                  }}
                >
                  恢复本轮转写 · 无需重新发送
                </button>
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
                    onClick={() => (cached ? go('result') : request())}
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
                  if (stage === 'prepare' || stage === 'consent') {
                    mic.clear()
                    setStage('prepare')
                  }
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
