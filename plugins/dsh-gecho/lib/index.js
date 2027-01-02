/**
 * dsh-gecho host half.
 *
 * 1. Provides the `gecho` service so the bundle's cordis.patch.yml can point one
 *    `@deepseek-ai/dsh-mcp-client` row at the bundled Gecho MCP server over stdio
 *    (the model-facing tools: mcp__gecho__*).
 * 2. Serves the sidebar panel's backend under `/gecho`: the unchanged Gecho
 *    workbench page (`GET /gecho/view`) and a tool-call endpoint
 *    (`POST /gecho/tools/call`) that runs the same code as the MCP tools, so the
 *    panel and the model always behave identically.
 *
 * Named exports only (no default export): a stray default export makes the
 * Loader collapse the namespace and drop `inject`/`apply`.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Stable Cordis plugin name. */
export const name = 'dsh-gecho'

/** Service provided by this plugin and injected by the mcp-client row. */
export const GECHO_SERVICE = 'gecho'

const here = dirname(fileURLToPath(import.meta.url))

/** Absolute path of the bundled single-file server (built by `npm run build:mcp-app-plugin`). */
export const SERVER_PATH = join(here, '..', 'server', 'mcp-app.cjs')
/** Bundled Skill root, a copy of plugins/gecho/skills made by the same build. */
export const SKILLS_DIR = join(here, '..', 'skills')
const VIEW_PATH = join(here, '..', 'server', 'workbench.html')

const MAX_BODY_BYTES = 64 * 1024

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.statusCode = status
  res.setHeader('content-type', type)
  res.setHeader('cache-control', 'no-store')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        reject(Object.assign(new Error('请求不是有效的 JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

let core
function loadCore() {
  // Lazy: the bundle is only needed when the panel is actually used.
  core ??= createRequire(import.meta.url)(SERVER_PATH)
  return core
}

/**
 * Status to reject with, or a falsy value to allow. Fails closed.
 * - DSH 0.1.5 - 0.2.x: the route asks `connection.requestRejection` itself.
 * - DSH 0.3+: that method is gone; the web server authenticates `auth: 'required'`
 *   routes first and passes the authenticated `peer` to the handler.
 */
function requestRejection(ctx, req, peer) {
  const connection = ctx.get?.('connection')
  if (typeof connection?.requestRejection === 'function') return connection.requestRejection({ headers: req.headers })
  return peer ? 0 : 403
}

async function route(req, res) {
  const path = new URL(req.url || '/', 'http://local').pathname.replace(/^\/gecho\/?/, '')
  const method = req.method || 'GET'

  if (method === 'GET' && path === 'view') {
    return send(res, 200, readFileSync(VIEW_PATH, 'utf8'), 'text/html; charset=utf-8')
  }
  if (method === 'POST' && path === 'tools/call') {
    const { name: toolName, arguments: args } = await readJson(req)
    const mod = loadCore()
    // Allowlist comes from the core itself so new tools never need adapter changes.
    if (!mod.toolNames.includes(toolName)) return send(res, 400, { error: `未知工具：${toolName}` })
    return send(res, 200, await mod.callTool(toolName, args ?? {}))
  }
  return send(res, 404, { error: 'Not found' })
}

/**
 * @param {object} ctx - plugin context.
 */
export function apply(ctx) {
  const log = ctx.logger ?? console
  log.info?.(`dsh-gecho: Gecho MCP server at ${SERVER_PATH}`)

  // Plain, unfrozen values on purpose: the mcp-client row validates the
  // interpolated config with schemastery, which rejects frozen objects.
  ctx.provide(GECHO_SERVICE, {
    path: SERVER_PATH,
    skillsDir: SKILLS_DIR,
    get args() {
      return [SERVER_PATH, '--stdio']
    },
  })

  ctx.inject(['webServer', 'connection'], (c) => {
    c.effect(() => c.webServer.register({
      kind: 'prefix',
      path: '/gecho',
      auth: 'required',
      handler: async (req, res, peer) => {
        try {
          const rejection = requestRejection(c, req, peer)
          if (rejection) return send(res, rejection, { error: '未授权' })
          await route(req, res)
        } catch (err) {
          if (res.headersSent) return res.end()
          send(res, err.status || 500, { error: err.message })
        }
      },
    }), 'dsh-gecho: /gecho routes')
  })
}
