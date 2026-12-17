// Run npm run build:anna first, then node tests/host-smoke.cjs <path-to-playwright-core>.
// Test-only host. All page requests are fulfilled locally or blocked.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { chromium } = require(process.argv[2] || 'playwright-core')

function fixture() {
  parent.calls = []
  parent.catalog = []
  parent.db = {}
  parent.conflicts = []
  const storage = {
    async get({ key }) {
      return structuredClone(parent.db[key] || { exists: false, value: null })
    },
    async set({ key, value, if_match }) {
      const row = parent.db[key]
      if (row?.etag !== if_match) {
        parent.conflicts.push(key)
        throw Error('precondition_failed')
      }
      const etag = String(1 + Number(row?.etag || 0))
      parent.db[key] = { value: structuredClone(value), etag, exists: true }
      return { etag }
    },
  }
  const model = 'fixture-only'
  const llm = {
    async catalog(args) {
      parent.catalog.push(args.serviceType)
      return {
        models: [
          {
            modelName: model,
            isUserPreferred: true,
            pricing: { unit: 'per_million_tokens', inputCU: 10, outputCU: 25, costMultiplier: 1 },
            capabilities: { contextLength: 64000, maxOutputTokens: 8192 },
          },
        ],
        quota: { remainingCU: 10 },
      }
    },
    async complete(request) {
      const prompt = JSON.parse(request.messages[0].content.text)
      const ledger = parent.db['minute-deck-ledger-v1']?.value
      parent.calls.push({ prompt, reserved: ledger?.pending, cap: request.maxTokens })
      if (parent.fail && prompt.outline) throw Error('Simulated timeout after dispatch')
      const data = prompt.outline
        ? {
            slides: prompt.outline.map((row) => ({
              id: row.id,
              body: row.point,
              core: '先讲清' + row.title,
              extra: '',
              key: '重点',
              check: '说明白了吗？',
              metrics: [],
            })),
          }
        : {
            outline: ['为什么做', '如何验证', '接下来做什么'].map((title, i) => ({
              title,
              point: ['先对齐范围', '核对活动流程', '明确下一步'][i],
              kind: ['lead', 'claim', 'decision'][i],
              weight: 3,
              source: [1],
              sec: [40, 78, 40][i],
            })),
          }
      return {
        role: 'assistant',
        model,
        content: { type: 'text', text: JSON.stringify(data) },
        stopReason: 'endTurn',
        usage: { inputTokens: 120, outputTokens: 180, totalTokens: 300 },
        _meta: { quotaConsumed: 0.025 },
      }
    },
  }
  const rpc = (methods) =>
    new Proxy(methods, {
      get(target, key) {
        if (key === 'then') throw Error('A host namespace must not be awaited')
        return target[key]
      },
    })
  parent.host = { llm: rpc(llm), storage: rpc(storage) }
}

async function main() {
  const bundle = path.resolve(__dirname, '../bundle')
  const base = 'https://minute-deck.invalid'
  const sdk = '/static/anna-apps/_sdk/latest/index.js'
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  })
  const errors = []
  try {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1366, height: 900 },
    })
    for (const fail of [false, true]) {
      const page = await context.newPage()
      page.setDefaultTimeout(5500)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        const p = url.pathname
        if (url.origin === base && route.request().method() === 'GET') {
          if (p === '/')
            return route.fulfill({
              contentType: 'text/html',
              body:
                '<meta charset="utf-8"><script>(' +
                fixture.toString() +
                ')();window.fail=' +
                fail +
                '</script>' +
                '<iframe src="/index.html" width="1320" height="850"></iframe>',
            })
          if (p === sdk)
            return route.fulfill({
              contentType: 'text/javascript',
              body: 'export const AnnaAppRuntime = {connect:async()=>parent.host};',
            })
          if (p === '/index.html' || /^\/assets\/[\w.-]+\.(css|js|png)$/.test(p)) {
            const file = path.join(bundle, p.slice(1))
            if (fs.existsSync(file)) return route.fulfill({ path: file })
          }
        }
        errors.push('Denied: ' + url)
        return route.abort()
      })
      await page.goto(base)
      const frame = page.frameLocator('iframe')
      const button = (name) => frame.getByRole('button', { name, exact: true })
      const snapshot = () =>
        page.evaluate(() => ({
          calls: window.calls,
          catalog: window.catalog,
          conflicts: window.conflicts,
          ledger: window.db['minute-deck-ledger-v1']?.value,
        }))
      const waitForSave = (phase) =>
        page.waitForFunction((p) => {
          const data = window.db['minute-deck-draft-v1']?.value
          return !!data && JSON.parse(data).project.phase === p
        }, phase)
      const reload = async () => {
        const navigated = page.waitForEvent('framenavigated', { predicate: (f) => !!f.parentFrame() })
        await page.evaluate(() => document.querySelector('iframe').contentWindow.location.reload())
        await navigated
      }
      await frame.getByLabel('汇报主题').fill('三页试讲')
      await frame.locator('#source').fill('本轮只核对活动流程。')
      await frame.getByLabel('幻灯片页数').selectOption('3')
      await button('生成大纲').evaluate((b) => {
        b.click()
        b.click()
      })
      await frame
        .getByLabel('第2页标题')
        .fill('确认后的标题')
        .catch(async (e) => {
          console.error(errors, await snapshot(), await frame.locator('body').innerText())
          throw e
        })
      await button('确认大纲，选模板').click()
      await button('生成 PPT').waitFor()
      const first = await snapshot()
      assert.equal(first.calls.length, 1)
      assert.equal(first.calls[0].prompt.pages, 3)
      assert.equal(first.calls[0].prompt.outline, undefined)
      assert.equal(first.ledger.used, 300)
      assert.equal(first.ledger.pending, false)
      await waitForSave(2)
      await button('生成 PPT').click()
      if (fail) {
        await frame.getByText(/费用尚未核实/).waitFor()
        await reload()
        await button('生成 PPT').click()
        await frame.getByText(/费用尚未核实/).waitFor()
      } else {
        await button('导出 PPTX').waitFor()
        await waitForSave(3)
        await reload()
        await button('导出 PPTX').waitFor()
        const slides = await page.evaluate(
          () => JSON.parse(window.db['minute-deck-draft-v1'].value).project.slides,
        )
        assert.equal(slides.length, 3)
        assert.equal(slides[1].title, '确认后的标题')
        assert.equal(slides[1].core, '先讲清确认后的标题')
      }
      const after = await snapshot()
      assert.deepEqual(after.conflicts, [])
      assert.deepEqual(after.catalog, ['text', 'text'])
      assert.equal(after.calls.length, 2)
      assert.ok(after.calls.every((c) => c.reserved && c.cap > 0))
      assert.equal(after.calls[1].prompt.outline[1].title, '确认后的标题')
      assert.equal(after.ledger.used, fail ? 300 : 600)
      assert.equal(after.ledger.cu, fail ? 0.025 : 0.05)
      assert.equal(after.ledger.pending, fail)
      assert.deepEqual([after.ledger.outline, after.ledger.slides], [1, 1])
      assert.deepEqual(errors, [])
      console.log(
        fail
          ? 'PASS timeout and reload block repeat billing'
          : 'PASS 3 slides, 2 requests, restored draft and usage',
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
