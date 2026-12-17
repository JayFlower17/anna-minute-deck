import type { Slide, Theme, Kind } from './lib/types'
export const labels: Record<Kind, string> = {
  lead: '开场',
  claim: '要点',
  data: '数据',
  steps: '步骤',
  decision: '结论',
}
export const pad = (n: number) => String(n).padStart(2, '0')

export function SlideView({
  page,
  index,
  total,
  theme,
}: {
  page: Slide
  index: number
  total: number
  theme: Theme | null
}) {
  const dark = page.kind === 'lead' || page.kind === 'decision'
  const style = theme?.pages[index === 0 ? 0 : 1]
  const accent = style ? '#' + style.accent : dark ? '#dfeaff' : '#254fff'
  const sub = style ? '#' + style.sub : dark ? '#dfeaff' : '#394e6f'
  const track = style ? '#' + style.track : '#dfe8fa'
  const data = page.kind === 'data' && page.metrics.length > 0
  const steps = page.kind === 'steps' && !!page.body.trim()
  const expanded = data || steps
  const bars =
    data && page.metrics.every((m) => /^\d+(\.\d+)?\s*[%％]$/.test(m.value) && parseFloat(m.value) <= 100)
  const valueSize = Math.min(7.8, 58 / Math.max(...page.metrics.map((m) => m.value.length)))
  const bodySize = page.body.length > 70 || page.body.split('\n').length > 2 ? 2 : 2.55
  return (
    <div
      className="md-slide"
      style={{
        background: style ? '#' + style.bg : dark ? '#142b59' : '#fff',
        color: style ? '#' + style.fg : dark ? 'white' : '#102043',
        fontFamily: theme?.body,
      }}
    >
      {style?.decor.map((d, i) => (
        <i
          key={i}
          style={{
            position: 'absolute',
            left: d.x * 100 + '%',
            top: d.y * 100 + '%',
            width: d.w * 100 + '%',
            height: d.h * 100 + '%',
            backgroundColor: d.color && '#' + d.color,
            backgroundImage: d.src && 'url(' + d.src + ')',
            backgroundSize: '100% 100%',
            borderRadius: d.kind === 'ellipse' ? '50%' : d.kind === 'roundRect' ? '1cqw' : 0,
          }}
        />
      ))}
      <div className="md-marker" style={{ color: accent }}>
        <i />
        {pad(index + 1)} / {pad(total)}　 {labels[page.kind]}
      </div>
      <div
        className={'md-heading' + (expanded ? ' high' : '')}
        style={{
          fontFamily: theme?.head,
          fontSize:
            (expanded
              ? page.title.length > 21
                ? 3.2
                : 3.84
              : page.title.length > 30
                ? 4.1
                : dark
                  ? 4.95
                  : 4.55) + 'cqw',
        }}
      >
        {page.title}
      </div>
      {data ? (
        <>
          <div className="md-pair">
            {page.metrics.map((m, j) => {
              const color = j === page.metrics.length - 1 ? accent : 'inherit'
              return (
                <div key={j} style={{ color }}>
                  <strong style={{ fontSize: valueSize + 'cqw' }}>{m.value}</strong>
                  <div
                    style={{
                      color: sub,
                      fontSize: (m.detail.length + m.label.length > 30 ? 1.38 : 1.88) + 'cqw',
                    }}
                  >
                    {[m.label, m.detail].filter(Boolean).join(' · ')}
                  </div>
                  {bars && (
                    <div className="md-track" style={{ background: track }}>
                      <div style={{ backgroundColor: 'currentColor', width: parseFloat(m.value) + '%' }} />
                    </div>
                  )}
                </div>
              )
            })}
            {page.metrics.length > 1 && <b style={{ color: accent }}>→</b>}
          </div>
          <div
            className="md-caption"
            style={{ color: sub, borderColor: track, fontSize: (page.body.length > 64 ? 1.6 : 1.98) + 'cqw' }}
          >
            {page.body}
          </div>
        </>
      ) : steps ? (
        <div className="md-steps">
          {page.body
            .split('\n')
            .filter(Boolean)
            .map((s, i) => (
              <div
                key={i}
                style={{ color: sub, borderColor: track, fontSize: (s.length > 55 ? 1.64 : 2.38) + 'cqw' }}
              >
                <b style={{ color: accent }}>{pad(i + 1)}</b>
                {s}
              </div>
            ))}
        </div>
      ) : (
        <div className="md-copy" style={{ color: sub, fontSize: bodySize + 'cqw' }}>
          {page.body}
        </div>
      )}
    </div>
  )
}
