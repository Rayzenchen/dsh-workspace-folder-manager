/**
 * Host half of `@local/dsh-workspace-folder-manager` 1.0.0.
 *
 * Two owner-only Web routes back the browser half:
 * - `GET  /plugin/workspace-folder-manager/status` reports, live and uncached,
 *   whether each Workspace's associated directory still exists;
 * - `POST /plugin/workspace-folder-manager/update` re-associates one Workspace
 *   with an existing directory and moves its accounted Sessions with it.
 *
 * Moving a Workspace is more than editing its `path`: DSH validates Workspace
 * membership from the immutable Session header cwd. A Session's *working
 * directory* is a projection over `workspace-root/change` events, however, so
 * this plugin:
 *   1. moves every accounted Session's working directory to the new folder —
 *      `workingDirectory.set()` for a live Agent, an appended
 *      `workspace-root/change` Session event for a stored Session;
 *   2. re-indexes those Sessions in the Workspace registry's session-path map
 *      so the workspace entity keeps them while its path changes;
 *   3. mutates the workspace path through the entity's own durable write path;
 *   4. stores the migrated workspace/session list in a small state file so the
 *      registry re-index can be replayed after a restart.
 *
 * If any Session cannot be moved, the Workspace path is left unchanged. The
 * working-directory append is deliberately the same event `WorkingDirectoryService`
 * writes, not a private Session format.
 *
 * Display text lives in the browser half; these routes return data only.
 */

import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'

/** Stable Cordis plugin name, matching the bundle patch row id. */
export const name = 'dsh-workspace-folder-manager'

/** The route carrier, authoritative Workspace registry, and Session seams. */
export const inject = ['webServer', 'workspaceRegistry', 'sessionPersistence', 'workingDirectory', 'agents']

const ROUTE_PREFIX = '/plugin/workspace-folder-manager'
const STATUS_PATH = `${ROUTE_PREFIX}/status`
const UPDATE_PATH = `${ROUTE_PREFIX}/update`
const MAX_BODY_BYTES = 16 * 1024
const STATE_VERSION = 1

/** Serialize re-association requests; a path move is one transaction. */
let updateTail = Promise.resolve()

/** Write one JSON response. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** One stable error response. */
function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } })
}

/** Owner-only admission: the browser half always calls as the local owner. */
function isOwner(peer) {
  return peer?.principal.kind === 'owner'
}

/** Read a bounded JSON request body. */
async function readJsonBody(req, res) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > MAX_BODY_BYTES) {
      sendError(res, 413, 'payload-too-large', 'request body is too large')
      return undefined
    }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') {
    sendError(res, 400, 'bad-request', 'request body must be JSON')
    return undefined
  }
  try {
    return JSON.parse(text)
  } catch {
    sendError(res, 400, 'bad-request', 'request body is not valid JSON')
    return undefined
  }
}

/** Project one Workspace into the small shape the browser needs. */
function workspaceView(workspace, status) {
  return {
    workspaceId: String(workspace.id),
    title: workspace.title,
    path: workspace.path,
    sessionCount: workspace.sessionIds.length,
    status,
  }
}

/** The durable state that lets a restart re-index migrated Sessions. */
function stateFile() {
  const base = process.env.DSH_PROFILE_DIR ?? join(homedir(), '.dsh')
  return join(base, 'workspace-folder-manager', 'repath.json')
}

/** Empty state. */
function emptyState() {
  return { version: STATE_VERSION, workspaces: {} }
}

/** Read the repath state, treating an absent/corrupt file as empty. */
async function loadRepathState(ctx) {
  try {
    const raw = await readFile(stateFile(), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object'
      || parsed.version !== STATE_VERSION
      || parsed.workspaces === null || typeof parsed.workspaces !== 'object') {
      throw new Error('unexpected state shape')
    }
    return parsed
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return emptyState()
    }
    ctx.logger.warn(`workspace-folder-manager: ignoring unreadable repath state: ${String(error)}`)
    return emptyState()
  }
}

/** Write the repath state atomically. */
async function saveRepathState(state) {
  const target = stateFile()
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${String(process.pid)}.${String(Date.now())}.tmp`
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  await rename(temporary, target)
}

/** The registry's private Session-path index, feature-detected. */
function sessionPathIndex(ctx) {
  const map = ctx.workspaceRegistry.sessionPaths
  if (!(map instanceof Map)) {
    throw new Error('this DSH build does not expose the Workspace session-path index')
  }
  return map
}

/** Restore one path entry in the registry index. */
function restoreSessionPaths(map, previous) {
  for (const [sessionId, path] of previous) {
    if (path === undefined) map.delete(sessionId)
    else map.set(sessionId, path)
  }
}

/**
 * Move one Session's working directory to `directory`.
 * @returns whether the Session still exists.
 */
async function migrateSessionWorkingDirectory(ctx, sessionId, directory) {
  const agents = ctx.get('agents')
  const agent = agents?.get(sessionId)
  if (agent !== undefined) {
    if (ctx.workingDirectory.get(agent.session) === directory) return true
    await ctx.workingDirectory.set(agent, directory)
    return true
  }

  const snapshot = await ctx.sessionPersistence.stat(sessionId)
  if (snapshot === undefined) return false
  const handle = await ctx.sessionPersistence.open(sessionId, 'write')
  try {
    let seq = snapshot.eventCount
    if (typeof seq !== 'number') {
      const read = await handle.read()
      seq = read.events.length
    }
    await handle.append([{
      type: 'workspace-root/change',
      seq,
      time: Date.now(),
      data: { cwd: directory },
    }])
    return true
  } finally {
    await handle.close()
  }
}

/** Re-index every migrated Session under its Workspace after a restart. */
async function restoreRepathState(ctx) {
  const state = await loadRepathState(ctx)
  let dirty = false
  let map
  try {
    map = sessionPathIndex(ctx)
  } catch (error) {
    ctx.logger.warn(`workspace-folder-manager: ${error instanceof Error ? error.message : String(error)}`)
    return
  }

  for (const [workspaceId, entry] of Object.entries(state.workspaces)) {
    const workspace = ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined
      || entry === null || typeof entry !== 'object'
      || entry.path !== workspace.path
      || !Array.isArray(entry.sessions)) {
      delete state.workspaces[workspaceId]
      dirty = true
      continue
    }
    const before = new Set(workspace.sessionIds)
    for (const sessionId of entry.sessions) {
      if (typeof sessionId === 'string') map.set(sessionId, workspace.path)
    }
    const membershipChanged = workspace.sessionIds.some(sessionId => !before.has(sessionId))
    if (membershipChanged && typeof workspace.mutate === 'function') {
      try {
        // Publish a feed increment so an already-open page sees the restored
        // membership without waiting for a reconnect.
        await workspace.mutate(record => ({ ...record }))
      } catch (error) {
        ctx.logger.warn(`workspace-folder-manager: could not publish restored workspace '${workspaceId}': ${String(error)}`)
      }
    }
  }

  if (dirty) {
    try {
      await saveRepathState(state)
    } catch (error) {
      ctx.logger.warn(`workspace-folder-manager: could not prune repath state: ${String(error)}`)
    }
  }
}

/** Answer the live status of every registered Workspace. */
async function handleStatus(ctx, res) {
  try {
    const workspaces = await Promise.all(ctx.workspaceRegistry.list().map(async workspace => {
      let status = 'missing-dir'
      try {
        status = await workspace.status()
      } catch {
        status = 'missing-dir'
      }
      return workspaceView(workspace, status)
    }))
    sendJson(res, 200, { ok: true, workspaces })
  } catch (error) {
    sendError(res, 500, 'io-error', error instanceof Error ? error.message : String(error))
  }
}

/** Re-associate one Workspace and move its accounted Sessions with it. */
async function handleUpdate(ctx, req, res) {
  const body = await readJsonBody(req, res)
  if (body === undefined) return

  const workspaceId = body?.workspaceId
  const requestedPath = body?.path
  if (typeof workspaceId !== 'string' || workspaceId === '') {
    sendError(res, 400, 'bad-request', 'workspaceId must be a non-empty string')
    return
  }
  if (typeof requestedPath !== 'string' || requestedPath === '' || !isAbsolute(requestedPath)) {
    sendError(res, 400, 'bad-request', 'path must be an absolute path')
    return
  }

  let canonical
  try {
    canonical = await realpath(requestedPath)
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      sendError(res, 400, 'missing-directory', `directory does not exist: ${requestedPath}`)
      return
    }
    sendError(res, 400, 'unreadable-directory', error instanceof Error ? error.message : String(error))
    return
  }

  try {
    const info = await stat(canonical)
    if (!info.isDirectory()) {
      sendError(res, 400, 'not-directory', `path is not a directory: ${canonical}`)
      return
    }
  } catch (error) {
    sendError(res, 400, 'unreadable-directory', error instanceof Error ? error.message : String(error))
    return
  }

  const workspace = ctx.workspaceRegistry.get(workspaceId)
  if (workspace === undefined) {
    sendError(res, 404, 'not-found', `workspace does not exist: ${workspaceId}`)
    return
  }

  const duplicate = ctx.workspaceRegistry.list().find(
    candidate => String(candidate.id) !== workspaceId && candidate.path === canonical,
  )
  if (duplicate !== undefined) {
    sendError(res, 409, 'duplicate-path', `directory is already associated with workspace: ${duplicate.title}`)
    return
  }

  if (workspace.path === canonical) {
    sendJson(res, 200, { ok: true, changed: false, workspace: workspaceView(workspace, 'ok') })
    return
  }

  if (typeof workspace.mutate !== 'function') {
    sendError(res, 501, 'unsupported', 'this DSH build does not expose the workspace record mutation path')
    return
  }

  let map
  try {
    map = sessionPathIndex(ctx)
  } catch (error) {
    sendError(res, 501, 'unsupported', error instanceof Error ? error.message : String(error))
    return
  }

  const state = await loadRepathState(ctx)
  const sessionIds = [...workspace.sessionIds]
  const migrated = []
  const failures = []

  for (const sessionId of sessionIds) {
    try {
      const exists = await migrateSessionWorkingDirectory(ctx, sessionId, canonical)
      if (exists) migrated.push(sessionId)
    } catch (error) {
      failures.push({ sessionId, message: error instanceof Error ? error.message : String(error) })
    }
  }

  if (failures.length > 0) {
    sendError(
      res,
      500,
      'migrate-failed',
      `${String(failures.length)} session(s) could not move to the new directory: ${failures[0].message}`,
    )
    return
  }

  const previousPaths = new Map()
  for (const sessionId of migrated) {
    previousPaths.set(sessionId, map.get(sessionId))
    map.set(sessionId, canonical)
  }

  const previousEntry = state.workspaces[workspaceId]
  state.workspaces[workspaceId] = { path: canonical, sessions: migrated }
  try {
    await saveRepathState(state)
  } catch (error) {
    restoreSessionPaths(map, previousPaths)
    sendError(res, 500, 'state-save-failed', error instanceof Error ? error.message : String(error))
    return
  }

  try {
    // The entity's own durable write path: table update + in-memory snapshot +
    // updatedAt stamp + candidate pruning. The patched session-path index makes
    // the migrated Sessions survive that pruning.
    await workspace.mutate(record => ({ ...record, path: canonical }))
  } catch (error) {
    restoreSessionPaths(map, previousPaths)
    if (previousEntry === undefined) delete state.workspaces[workspaceId]
    else state.workspaces[workspaceId] = previousEntry
    try {
      await saveRepathState(state)
    } catch (rollbackError) {
      ctx.logger.warn(`workspace-folder-manager: repath state rollback failed: ${String(rollbackError)}`)
    }
    sendError(res, 500, 'update-failed', error instanceof Error ? error.message : String(error))
    return
  }

  sendJson(res, 200, {
    ok: true,
    changed: true,
    workspace: workspaceView(workspace, 'ok'),
  })
}

/** Run one Workspace mutation at a time; a move is a single transaction. */
function enqueueOperation(operation) {
  const next = updateTail.then(operation, operation)
  updateTail = next.then(() => {}, () => {})
  return next
}

/** Queue one re-association. */
function enqueueUpdate(ctx, req, res) {
  return enqueueOperation(() => handleUpdate(ctx, req, res))
}

/**
 * Register the two routes for this plugin's lifetime, then replay any durable
 * Session re-indexing from a previous process.
 * @param ctx - Host context carrying the Web server, Workspace registry, and Session seams.
 */
export async function apply(ctx) {
  try {
    await restoreRepathState(ctx)
  } catch (error) {
    ctx.logger.warn(`workspace-folder-manager: could not restore session membership: ${String(error)}`)
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendError(res, 403, 'forbidden', 'owner access is required')
        return
      }
      if (req.method !== 'GET') {
        res.setHeader('allow', 'GET')
        sendError(res, 405, 'method-not-allowed', 'only GET is supported')
        return
      }
      await handleStatus(ctx, res)
    },
  }), 'workspace-folder-manager: status route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: UPDATE_PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendError(res, 403, 'forbidden', 'owner access is required')
        return
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST')
        sendError(res, 405, 'method-not-allowed', 'only POST is supported')
        return
      }
      await enqueueUpdate(ctx, req, res)
    },
  }), 'workspace-folder-manager: update route')
}
