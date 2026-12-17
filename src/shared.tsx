import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { fmt, spoken } from './lib/timing'
import type { Outline } from './lib/types'
import { online, pricingNote, useBudget } from './lib/platform'
export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={'pop' + (wide ? ' wide' : '')}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
    >
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button className="icon" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Budget({ close }: { close: () => void }) {
  const b = useBudget()
  const [error, report] = useState('')
  const [rates, setRates] = useState<string[]>([])
  useEffect(() => {
    if (!online) return
    let current = true
    void Promise.all(
      (['text', 'stt'] as const).map((type) =>
        pricingNote(type).catch((e) => (type === 'text' ? '文字' : '转写') + ' · ' + msg(e)),
      ),
    ).then((items) => {
      if (current) setRates(items)
    })
    return () => {
      current = false
    }
  }, [])
  const [t, token] = useState(b.tokenLimit),
    [c, cost] = useState(b.cuLimit),
    [r, round] = useState(b.rounds)
  const bad = !Number.isSafeInteger(t) || t < Math.max(1, b.used) || !Number.isFinite(c) || c <= 0 || c < b.cu
  return (
    <Dialog title="项目用量" close={close}>
      <p className="note">
        {online ? '实际费用以 Anna 结算为准。' : '以下是模拟用量，未调用 Anna，不扣平台额度。'}
      </p>
      <div className="usage">
        {[
          ['大纲', b.outline],
          ['成稿', b.slides],
          ['复盘', b.feedback],
        ].map(([s, n]) => (
          <div key={s}>
            {s}
            <strong>{n} 次</strong>
          </div>
        ))}
      </div>
      <p>
        已用 {b.used.toLocaleString()} Token　{+b.cu.toFixed(4)} CU
      </p>
      {online && (
        <div className="note">
          {b.model && <div>最近使用 {b.model}</div>}
          {rates.length ? rates.map((s, i) => <div key={i}>{s}</div>) : '正在查询 Anna 单价…'}
        </div>
      )}
      <div className="fields">
        <label>
          文字 Token 上限
          <input type="number" min="1" value={t || ''} onChange={(e) => token(+e.target.value)} />
        </label>
        <label>
          总费用上限（CU）
          <input type="number" min=".01" step=".1" value={c || ''} onChange={(e) => cost(+e.target.value)} />
        </label>
      </div>
      <label>
        每次深度复盘最多请求
        <select value={r} onChange={(e) => round(+e.target.value)}>
          <option value={1}>1 轮</option>
          <option value={2}>2 轮</option>
        </select>
      </label>
      {b.pending && <p className="warn">还有用量待核对，暂不发起新请求。</p>}
      {bad && <p className="warn">上限须为正数，不能低于已用量。Token 请填整数。</p>}
      {error && (
        <p role="alert" className="warn">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          className="btn primary"
          disabled={bad || b.pending}
          onClick={() => {
            try {
              b.setLimits(t, c, r)
              close()
            } catch (e) {
              report(msg(e))
            }
          }}
        >
          保存设置
        </button>
      </div>
    </Dialog>
  )
}
export function TimeSummary({ pages, minutes }: { pages: Outline[]; minutes: number }) {
  const sec = spoken(minutes, pages.length)
  return (
    <div className="times">
      <div className="row">
        <h3 className="grow">时间安排</h3>
        <b>{minutes} 分钟</b>
      </div>
      <div className="bar">
        {pages.map((p, i) => (
          <i
            key={p.id}
            title={p.title + '  ' + p.sec + ' 秒'}
            style={{ flex: p.sec, backgroundColor: ['#294fff', '#6783ff', '#1735bd', '#8ba5f5'][i % 4] }}
          />
        ))}
        <i style={{ flex: minutes * 60 - sec }} />
      </div>
      <div className="row">
        <span className="grow">讲述 · {pages.length} 页</span>
        <b>{fmt(sec)}</b>
      </div>
      <div className="row">
        <span className="grow">翻页 · 每次 2 秒</span>
        <b>{fmt(2 * (pages.length - 1))}</b>
      </div>
      <div className="row">
        <span className="grow">机动 · 10%</span>
        <b>{fmt(minutes * 6)}</b>
      </div>
    </div>
  )
}
export const msg = (err: unknown) => (err instanceof Error ? err.message : '操作失败，请重试。')
export function Minutes({ value, change }: { value: number; change: (n: number) => void }) {
  return (
    <select value={value} onChange={(e) => change(+e.target.value)}>
      {Array.from({ length: 19 }, (_, i) => (
        <option key={i} value={i + 2}>
          {i + 2} 分钟
        </option>
      ))}
    </select>
  )
}
