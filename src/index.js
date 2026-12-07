// W1 T2 最小入口：只证明「wrangler dev 能跑通 + D1 绑定可读」。
// 业务端点（signup/login/me）在 T5 补，本文件保持极小。
import { Hono } from 'hono'

const app = new Hono()

app.get('/api/health', async (c) => {
  const out = { ok: true, ts: new Date().toISOString(), db: 'unknown' }
  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first()
    out.db = 'ok'
  } catch (err) {
    // D1 尚未建库/未填 database_id 时不应让探活 500，降级为标记
    out.db = 'unavailable'
  }
  return c.json(out)
})

app.onError((err, c) => {
  console.error('[onError]', err)
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Server error' } }, 500)
})

app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404))

export default app
