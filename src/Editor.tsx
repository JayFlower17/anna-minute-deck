import { useEffect, useState } from 'react'
import {
  Info,
  LockKeyhole,
  LockKeyholeOpen,
  PencilLine,
  Play,
  SlidersHorizontal,
  Download,
  Plus,
  Trash2,
} from 'lucide-react'
import type { Slide, Theme, Metric } from './lib/types'
import { balance, estimate, fitSpeech, fmt, speech } from './lib/timing'
import { SlideView, labels, pad } from './SlideView'
import { Dialog, Minutes, TimeSummary, msg } from './shared'
import { Themes } from './Plan'
import { exportPptx } from './lib/export'
import { download } from './lib/platform'
import { practice, checklist, target, type History } from './lib/practice'
export type Panel = 'timing' | 'template' | 'edit' | 'export' | 'practice' | null
type Props = {
  slides: Slide[]
  minutes: number
  theme: Theme | null
  index: number
  title: string
  records: History
  extra: Record<string, string>
  select: (at: number) => void
  writing: boolean
  write: (on: boolean) => void
  show: (p: Panel) => void
  panel: Panel
  train: (all: boolean) => void
  edit: (i: number, p: Partial<Slide>) => void
  setTime: (slides: Slide[], minutes: number) => void
  setTheme: (theme: Theme | null) => void
  info: (s: string) => void
}
function Timing({ slides, index, minutes, extra, setTime, show }: Props) {
  const [time, change] = useState(minutes)
  const [sec, seconds] = useState<number | null>(null)
  const [after, scope] = useState(false)
  const [fixed, fix] = useState(slides[index].locked)
  const [trim, adjust] = useState(true)
  let plan: Slide[] = [],
    problem = ''
  try {
    const rows = slides.map((p, i) => (i === index ? { ...p, locked: fixed } : p))
    plan = balance(
      rows,
      time,
      sec !== null || after ? { index, sec: sec ?? slides[index].sec, after } : undefined,
    )
  } catch (e) {
    problem = msg(e)
  }
  const revised = plan.map((p, i) =>
    trim && p.sec !== slides[i].sec ? fitSpeech(p, extra[p.id] ?? p.extra) : p,
  )
  const changed = revised.filter((p, i) => p.extra !== slides[i].extra).length
  const over = revised.filter((p) => estimate(speech(p)) > p.sec)
  return (
    <Dialog title="调整时间" close={() => show(null)}>
      <div className="fields">
        <label>
          汇报时长
          <Minutes value={time} change={change} />
        </label>
        <label>
          第 {index + 1} 页（秒）
          <input
            aria-label="本页秒数"
            type="number"
            min="5"
            disabled={fixed}
            value={sec === null ? (plan[index]?.sec ?? slides[index].sec) : sec || ''}
            onChange={(e) => seconds(+e.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <button
          className={'btn ghost' + (fixed ? ' active' : '')}
          onClick={() => {
            fix(!fixed)
            if (fixed) seconds(null)
            else seconds(sec ?? plan[index]?.sec ?? slides[index].sec)
          }}
        >
          {fixed ? <LockKeyhole /> : <LockKeyholeOpen />}
          {fixed ? '已锁定本页' : '锁定本页'}
        </button>
        <select
          aria-label="调整范围"
          value={after ? 'after' : 'all'}
          onChange={(e) => scope(e.target.value === 'after')}
        >
          <option value="all">调整其他未锁定页</option>
          <option value="after">只调整后续未锁定页</option>
        </select>
      </div>
      {problem ? (
        <p className="warn" role="alert">
          {problem}
        </p>
      ) : (
        <>
          <TimeSummary pages={plan} minutes={time} />
          <div className="diff">
            {plan.map((p, i) => (
              <div key={p.id} className="row">
                <small>{pad(i + 1)}</small>
                <span className="grow">{p.title}</span>
                {p.locked && <LockKeyhole />}
                <span>{fmt(slides[i].sec)}</span>→<b>{fmt(p.sec)}</b>
              </div>
            ))}
          </div>
          <label className="toggle">
            <input type="checkbox" checked={trim} onChange={(e) => adjust(e.target.checked)} />
            按完整句增减补充讲稿，保留核心句
          </label>
          {changed > 0 && <p className="note">将调整 {changed} 页补充讲稿，应用后可撤销。</p>}
          {!!over.length && <p className="warn">{over.length} 页仍可能超时，建议试讲后精简。</p>}
        </>
      )}
      <div className="actions">
        <button className="btn" onClick={() => show(null)}>
          取消
        </button>
        <button
          className="btn primary"
          disabled={!!problem}
          onClick={() => {
            setTime(revised, time)
            show(null)
          }}
        >
          应用时间
        </button>
      </div>
    </Dialog>
  )
}
function Content({ page, save, close }: { page: Slide; save: (s: Slide) => void; close: () => void }) {
  const [draft, set] = useState(page)
  function metric(i: number, p: Partial<Metric>) {
    set({ ...draft, metrics: draft.metrics.map((m, j) => (j === i ? { ...m, ...p } : m)) })
  }
  const bad =
    !draft.title.trim() ||
    !draft.body.trim() ||
    draft.body.split('\n').length > 3 ||
    draft.metrics.some((m) => !m.label.trim() || !m.value.trim())
  return (
    <Dialog title="编辑页面" close={close}>
      <label>
        页标题
        <input
          maxLength={36}
          value={draft.title}
          onChange={(e) => set({ ...draft, title: e.target.value })}
        />
      </label>
      <label>
        正文 · 最多三行
        <textarea
          rows={4}
          maxLength={100}
          value={draft.body}
          onChange={(e) => set({ ...draft, body: e.target.value })}
        />
      </label>
      {draft.kind === 'data' && (
        <>
          {draft.metrics.map((m, i) => (
            <div key={i} className="row metric">
              <input
                aria-label="指标名"
                placeholder="名称"
                value={m.label}
                maxLength={16}
                onChange={(e) => metric(i, { label: e.target.value })}
              />
              <input
                aria-label="数值"
                placeholder="含单位"
                value={m.value}
                maxLength={16}
                onChange={(e) => metric(i, { value: e.target.value })}
              />
              <input
                aria-label="指标补充"
                placeholder="补充说明"
                value={m.detail}
                maxLength={30}
                onChange={(e) => metric(i, { detail: e.target.value })}
              />
              <button
                className="icon"
                onClick={() => set({ ...draft, metrics: draft.metrics.filter((_, j) => i !== j) })}
                aria-label="删除指标"
              >
                <Trash2 />
              </button>
            </div>
          ))}
          {draft.metrics.length < 2 && (
            <button
              className="btn ghost"
              onClick={() =>
                set({ ...draft, metrics: [...draft.metrics, { value: '', label: '', detail: '' }] })
              }
            >
              <Plus />
              添加指标
            </button>
          )}
        </>
      )}
      <p className="note">修改页面后，请同步核对讲稿中的数字和表述。</p>
      {bad && <p className="warn">请补齐标题、正文和已有指标，并将正文控制在三行内。</p>}
      <div className="actions">
        <button className="btn" onClick={close}>
          取消
        </button>
        <button className="btn primary" disabled={bad} onClick={() => save(draft)}>
          保存页面
        </button>
      </div>
    </Dialog>
  )
}
export function Editor(props: Props) {
  const {
    slides,
    minutes,
    theme,
    index,
    title,
    records,
    select,
    writing,
    write,
    show,
    panel,
    train,
    edit,
    setTheme,
    info,
  } = props
  const p = slides[index]
  const [keys, view] = useState(false),
    [saving, wait] = useState(false)
  const [picked, choose] = useState(theme)
  const [loadingTheme, setLoadingTheme] = useState(false)
  const [error, report] = useState('')
  const close = () => {
    if (!saving) {
      show(null)
      report('')
    }
  }
  const { last, status } = practice(p, records)
  const next = target(slides, records)
  const missing = slides.filter((s) => practice(s, records).last === undefined).length
  const problems = slides.map((s, i) => ({ i, why: practice(s, records).problem })).filter((x) => x.why)
  const short = estimate(speech(p))
  useEffect(() => {
    document.getElementById('thumb-' + index)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [index])
  useEffect(() => {
    choose(theme)
    report('')
  }, [panel, theme])
  async function list() {
    try {
      const text = checklist(title, minutes, slides, records)
      await download(new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' }), '限时练习清单.txt')
    } catch (e) {
      report(msg(e))
    }
  }
  async function save() {
    if (saving) return
    wait(true)
    try {
      const file = await exportPptx(title, slides, theme)
      await download(
        file,
        (title
          .trim()
          .replace(/[<>:"/\\|?*]/g, '_')
          .slice(0, 60) || '准点汇报') + '.pptx',
      )
      show(null)
      info('已生成可编辑的 PPTX，讲稿在演讲者备注里。')
    } catch (e) {
      report(msg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <main className="workbench">
      <section className="canvas">
        <div className="row">
          <span className="grow">
            第 {index + 1} / {slides.length} 页　{labels[p.kind]}
          </span>
          <button className="btn ghost" onClick={() => show('edit')}>
            <PencilLine />
            编辑页面
          </button>
        </div>
        <div className="paper">
          <SlideView page={p} index={index} total={slides.length} theme={theme} />
        </div>
        <div className="film">
          {slides.map((s, i) => (
            <button
              key={s.id}
              id={'thumb-' + i}
              className={index === i ? 'chosen' : ''}
              aria-label={'第' + (i + 1) + '页 ' + s.title}
              aria-current={index === i ? 'page' : undefined}
              onClick={() => select(i)}
            >
              <div className="paper">
                <SlideView page={s} index={i} total={slides.length} theme={theme} />
              </div>
              <div className="row">
                <span>
                  {pad(i + 1)} {labels[s.kind]}
                </span>
                {s.locked && <LockKeyhole />}
                <span className="grow" />
                {fmt(s.sec)}
              </div>
            </button>
          ))}
        </div>
      </section>
      <aside className="reader">
        <div className="row">
          <h2 className="grow">{writing ? '修改讲稿' : '本页试讲'}</h2>
          {writing ? (
            <button className="btn" onClick={() => write(false)}>
              完成改稿
            </button>
          ) : (
            <button className="btn ghost plan-link" onClick={() => show('practice')}>
              练习清单
            </button>
          )}
        </div>
        <div className="clock row">
          {!writing && <strong>{fmt(p.sec)}</strong>}
          <div>
            本页目标 <b>{p.sec} 秒</b>
            <div className={short > p.sec ? 'warn' : 'note'}>
              {short ? '稿长估时约 ' + short + ' 秒' : '缺讲稿'}
              {short > p.sec ? '，可能超时' : ''}
            </div>
            {(last != null || records[p.id]?.length > 0) && <div>{status}</div>}
            <button className="btn ghost" onClick={() => show('timing')}>
              <SlidersHorizontal />
              调时间
            </button>
          </div>
        </div>
        {!writing ? (
          <>
            <button className="btn primary" onClick={() => train(false)}>
              <Play />
              试讲本页
            </button>
            <div className="row under">
              <button aria-pressed={!keys} onClick={() => view(false)}>
                逐字稿
              </button>
              <button aria-pressed={keys} onClick={() => view(true)}>
                关键词
              </button>
              <span className="grow" />
              <button onClick={() => write(true)}>
                <PencilLine />
                修改讲稿
              </button>
            </div>
            <div className="speech">{(keys ? p.key : speech(p)) || '尚无内容，可以在改稿中补充。'}</div>
            <div className="cue">
              <Info />
              <b>自查重点</b>
              <span>{p.check || '用一句话说清本页的要点。'}</span>
            </div>
          </>
        ) : (
          <div className="writer">
            <label>
              核心句
              <textarea
                rows={3}
                maxLength={640}
                value={p.core}
                onChange={(e) => edit(index, { core: e.target.value })}
              />
            </label>
            <label>
              补充讲稿
              <textarea
                rows={4}
                maxLength={1000}
                value={p.extra}
                onChange={(e) => edit(index, { extra: e.target.value })}
              />
            </label>
            <label>
              关键词
              <input value={p.key} maxLength={100} onChange={(e) => edit(index, { key: e.target.value })} />
            </label>
            <label>
              自查重点
              <input
                value={p.check}
                maxLength={120}
                onChange={(e) => edit(index, { check: e.target.value })}
              />
            </label>
            <button className="btn primary" onClick={() => train(false)}>
              <Play />
              试讲本页
            </button>
          </div>
        )}
      </aside>
      {panel === 'timing' && <Timing {...props} />}
      {panel === 'edit' && (
        <Content
          page={p}
          save={(s) => {
            edit(index, { title: s.title, body: s.body, metrics: s.metrics })
            close()
          }}
          close={close}
        />
      )}
      {panel === 'template' && (
        <Dialog title="更换模板" close={close} wide>
          <Themes onBusy={setLoadingTheme} theme={picked} choose={choose} pages={slides} report={report} />
          {error && <p className="warn">{error}</p>}
          <div className="actions">
            <button
              className="btn primary"
              disabled={loadingTheme}
              onClick={() => {
                setTheme(picked)
                close()
              }}
            >
              应用到全部页面
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'practice' && (
        <Dialog title="限时练习清单" close={close}>
          <p>先看稿练开场和重点页，再看关键词复述。最后脱稿讲一遍，把翻页和停顿也算进 {minutes} 分钟。</p>
          <div className="practice-list">
            {slides.map((s, i) => (
              <button
                key={s.id}
                onClick={() => {
                  select(i)
                  close()
                  train(false)
                }}
              >
                <b>{pad(i + 1)}</b>
                <span>
                  <strong>{s.title}</strong>
                  <small>{s.check || '说清本页要点'}</small>
                  <small>
                    {practice(s, records).status}
                    {next === i ? ' · 建议先练' : ''}
                  </small>
                </span>
                <span>
                  {fmt(s.sec)} <Play size={14} />
                </span>
              </button>
            ))}
          </div>
          {error && <p className="warn">{error}</p>}
          <div className="actions">
            <button className="btn" onClick={list}>
              <Download />
              下载练习清单
            </button>
            <button
              className="btn primary"
              onClick={() => {
                close()
                train(true)
              }}
            >
              <Play />
              全稿试讲
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'export' && (
        <Dialog title="导出 PPTX" close={close}>
          <h3>{title}</h3>
          <p>
            {minutes} 分钟 · {slides.length} 页 · 16∶9
          </p>
          <p className="note">
            标题、正文和指标可以在 PowerPoint 或 WPS 中编辑。讲稿写入备注，录音不随文件导出。
          </p>
          <p>{missing ? '当前版本还有 ' + missing + ' 页未试讲。' : '当前版本的所有页面都已练过。'}</p>
          {problems.length > 0 && (
            <div className="flags">
              {problems.map((x) => (
                <button
                  key={x.i}
                  onClick={() => {
                    select(x.i)
                    close()
                  }}
                >
                  第 {x.i + 1} 页 · {x.why}
                </button>
              ))}
            </div>
          )}
          <button className="btn ghost plan-link" onClick={list}>
            <Download />
            下载练习清单
          </button>
          {error && <p className="warn">{error}</p>}
          <div className="actions">
            <button
              className="btn"
              disabled={saving}
              onClick={() => {
                select(next)
                close()
                train(false)
              }}
            >
              <Play />
              先练第 {next + 1} 页
            </button>
            <button className="btn primary" disabled={saving} onClick={save}>
              <Download />
              {saving ? '正在打包…' : '下载 PPTX'}
            </button>
          </div>
        </Dialog>
      )}
    </main>
  )
}
