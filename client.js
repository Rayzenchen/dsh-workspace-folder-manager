/**
 * Browser half of `@local/dsh-workspace-folder-manager` 1.0.1.
 *
 * Three surfaces, all anchored on shipped seams:
 * 1. The workspace context menu gets one data contribution at order 250, so it
 *    sits after open-in-app's "Show in Finder" (200) and before the separator
 *    owned by "Delete workspace" (300).
 * 2. A red question mark is painted over the leading folder cell of a
 *    workspace row whose Host status is `missing-dir`. The mark is CSS only:
 *    the row gets a data attribute, no node is inserted, so the sidebar's
 *    React tree and the Workspace categories / running-indicator DOM
 *    decorations keep working.
 * 3. A shell-overlay dialog shows the current path, its live status, and a
 *    native folder picker; applying posts the new path to the Host, which moves
 *    every session in the workspace to the new working directory and keeps it
 *    in the original workspace.
 *
 * Status is polled; every sidebar row rebuild is re-marked through a
 * MutationObserver scoped to `[data-slot="sidebar.workspaces"]`.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-workspace-folder-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace owned by this plugin. */
    const NS = 'workspace-folder-manager'
    const STATUS_PATH = '/plugin/workspace-folder-manager/status'
    const UPDATE_PATH = '/plugin/workspace-folder-manager/update'

    /** Shipped Workspace group-row seam: `data-row-key="workspace:<workspaceId>"`. */
    const ROW_SELECTOR = '[data-row-key^="workspace:"]'
    const ROW_PREFIX = 'workspace:'
    /** Marks a row whose associated directory is missing; read by the style below. */
    const ROW_ATTRIBUTE = 'data-dsh-wfm-missing'
    /** Stores the exact title text this half owns, so locale changes can replace it safely. */
    const TITLE_ATTRIBUTE = 'data-dsh-wfm-title'
    const STYLE_ID = 'dsh-wfm-style'
    const REGION_SELECTOR = '[data-slot="sidebar.workspaces"]'
    const POLL_MS = 3000

    const zh = {
      'menu.manage': '管理关联文件夹',
      'status.badgeTitle': '关联文件夹丢失，点击“…”重新选择',
      'dialog.title': '管理关联文件夹',
      'dialog.currentLabel': '当前关联文件夹路径',
      'dialog.nextLabel': '新的关联文件夹',
      'dialog.statusOk': '文件夹存在',
      'dialog.statusMissing': '文件夹丢失',
      'dialog.statusUnknown': '尚未检查',
      'dialog.hint': '更改关联文件夹不会移动或删除旧会话，只会使此工作区下的后续交互（无论是在旧会话中还是在新会话中）以新文件夹为默认工作区域。',
      'dialog.missingHint': '原路径当前为空（文件夹可能被重命名、移走或删除），请选择新的关联文件夹——这不会移动或删除旧会话，只会使后续交互以新文件夹为默认工作区域。',
      'dialog.pick': '重新选择文件夹…',
      'dialog.picking': '正在打开…',
      'dialog.repick': '重新选择…',
      'dialog.apply': '应用更改',
      'dialog.applying': '正在更新…',
      'dialog.cancel': '取消',
      'dialog.close': '关闭',
      'dialog.pickFailed': '无法打开文件夹选择器，请重试。',
      'dialog.error.generic': '更新失败：{message}',
      'dialog.error.migrateFailed': '有会话没能切换到新文件夹，工作区关联没有更改。请关闭这些会话后重试。',
      'dialog.error.stateSaveFailed': '无法保存插件状态，工作区关联没有更改。',
      'dialog.error.notFound': '找不到这个工作区，它可能已被删除。',
      'dialog.error.missing': '所选文件夹不存在或已被移动，请重新选择。',
      'dialog.error.notDirectory': '所选路径不是文件夹。',
      'dialog.error.duplicate': '这个文件夹已经关联到另一个工作区，请选择其他文件夹。',
      'dialog.error.unsupported': '当前 DSH 版本不支持更改关联文件夹。',
      'dialog.error.forbidden': '没有权限执行此操作。',
      'toast.updated': '已更新关联文件夹',
      'toast.updatedWithSessions': '已更新关联文件夹；{n} 个会话已切换到新目录',
      'toast.unchanged': '关联文件夹未更改',
    }

    const en = {
      'menu.manage': 'Manage associated folder',
      'status.badgeTitle': 'Associated folder is missing. Open “...” to choose another folder.',
      'dialog.title': 'Manage associated folder',
      'dialog.currentLabel': 'Current associated folder path',
      'dialog.nextLabel': 'New associated folder',
      'dialog.statusOk': 'Folder exists',
      'dialog.statusMissing': 'Folder missing',
      'dialog.statusUnknown': 'Not checked yet',
      'dialog.hint': 'Changing the associated folder does not move or delete old sessions; it only makes the new folder the default working area for future interactions in this workspace (whether in an old session or a new one).',
      'dialog.missingHint': 'The original path is currently empty (the folder may be renamed, moved, or deleted). Choose a new associated folder—this will not move or delete old sessions; future interactions will use the new folder as the default working area.',
      'dialog.pick': 'Choose another folder…',
      'dialog.picking': 'Opening…',
      'dialog.repick': 'Choose again…',
      'dialog.apply': 'Apply change',
      'dialog.applying': 'Updating…',
      'dialog.cancel': 'Cancel',
      'dialog.close': 'Close',
      'dialog.pickFailed': 'Could not open the folder picker. Try again.',
      'dialog.error.generic': 'Update failed: {message}',
      'dialog.error.migrateFailed': 'Some sessions could not switch to the new folder, so the workspace association was left unchanged. Close those sessions and try again.',
      'dialog.error.stateSaveFailed': 'Could not save the plugin state, so the workspace association was left unchanged.',
      'dialog.error.notFound': 'This workspace no longer exists.',
      'dialog.error.missing': 'The selected folder does not exist or was moved. Choose it again.',
      'dialog.error.notDirectory': 'The selected path is not a folder.',
      'dialog.error.duplicate': 'That folder is already associated with another workspace. Choose a different folder.',
      'dialog.error.unsupported': 'This DSH build does not support changing the associated folder.',
      'dialog.error.forbidden': 'You do not have permission for this action.',
      'toast.updated': 'Associated folder updated',
      'toast.updatedWithSessions': 'Associated folder updated; {n} sessions switched to the new directory',
      'toast.unchanged': 'Associated folder unchanged',
    }

    /**
     * The badge and dialog styles. The badge is a red question mark with a
     * sidebar-colored halo, drawn over whichever leading cell the shipped row
     * currently shows: the folder normally, the chevron while the row is
     * hovered. Both are direct 16px cells of the workspace row.
     */
    const CSS = `
[${ROW_ATTRIBUTE}="true"] > span[class*="folder"],
[${ROW_ATTRIBUTE}="true"] > span[class*="chevron"] {
  position: relative;
}
[${ROW_ATTRIBUTE}="true"] > span[class*="folder"]::after,
[${ROW_ATTRIBUTE}="true"] > span[class*="chevron"]::after {
  content: "?";
  position: absolute;
  top: -3px;
  right: -4px;
  z-index: 2;
  pointer-events: none;
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
  line-height: 1;
  color: var(--dsw-alias-state-error-primary);
  text-shadow:
    0 0 1px var(--dsw-specific-sidebar-fill),
    0 0 2px var(--dsw-specific-sidebar-fill),
    0 0 2px var(--dsw-specific-sidebar-fill);
}
.dsh-wfm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 0.32);
}
.dsh-wfm-panel {
  position: relative;
  box-sizing: border-box;
  width: min(480px, 100%);
  max-height: min(80vh, 640px);
  overflow: auto;
  padding: 20px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 20px 60px rgb(0 0 0 / 0.28);
}
.dsh-wfm-title {
  padding-right: 28px;
  font-size: 16px;
  font-weight: 600;
  line-height: 22px;
}
.dsh-wfm-subtitle {
  margin-top: 4px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wfm-section {
  margin-top: 16px;
}
.dsh-wfm-label {
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wfm-path {
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 18px;
  word-break: break-all;
}
.dsh-wfm-next {
  border-color: var(--dsw-alias-brand-primary);
}
.dsh-wfm-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wfm-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-idle-primary);
}
.dsh-wfm-dot[data-tone="ok"] {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-wfm-dot[data-tone="missing"] {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-wfm-hint {
  margin-top: 14px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wfm-hint.dsh-wfm-warning {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-wfm-error {
  margin-top: 12px;
  padding: 9px 10px;
  border: 1px solid var(--dsw-alias-state-error-primary);
  border-radius: 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-wfm-close {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.dsh-wfm-close:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-wfm-close:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-wfm-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
.dsh-wfm-button {
  min-height: 32px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.dsh-wfm-button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-wfm-button[data-variant="primary"] {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
}
.dsh-wfm-button[data-variant="primary"]:hover:not(:disabled) {
  filter: brightness(1.06);
}
.dsh-wfm-button:disabled {
  opacity: 0.55;
  cursor: default;
}
`

    /** The workspace-folder glyph used by the context-menu row. */
    function ManageFolderIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        'aria-hidden': true,
        focusable: false,
        style: { display: 'block' },
      },
      h('g', { transform: 'rotate(-45 8 8)' },
        h('path', {
          d: 'M12.75 4.5V9.5C12.75 10.7598 12.2496 11.968 11.3588 12.8588C10.468 13.7496 9.25978 14.25 8 14.25C6.74022 14.25 5.53204 13.7496 4.64124 12.8588C3.75045 11.968 3.25 10.7598 3.25 9.5V5C3.25 4.13805 3.59241 3.3114 4.2019 2.7019C4.8114 2.09241 5.63805 1.75 6.5 1.75C7.36195 1.75 8.1886 2.09241 8.7981 2.7019C9.40759 3.3114 9.75 4.13805 9.75 5V9.5C9.75 9.96413 9.56563 10.4092 9.23744 10.7374C8.90925 11.0656 8.46413 11.25 8 11.25C7.53587 11.25 7.09075 11.0656 6.76256 10.7374C6.43437 10.4092 6.25 9.96413 6.25 9.5V5.5',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          vectorEffect: 'non-scaling-stroke',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })
      ))
    }

    /** Minimal snapshot store shared by the dialog action and its overlay entry. */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set: (next) => {
          value = next
          for (const listener of listeners) listener()
        },
      }
    }

    /** Subscribe a component to a plain snapshot store, with a React 17 fallback. */
    function useSnapshot(store) {
      const subscribe = React.useCallback(
        (listener) => store.subscribe(listener),
        [store],
      )
      const getSnapshot = React.useCallback(() => store.getSnapshot(), [store])
      return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    /** Fetch and parse one JSON route, turning failures into a typed error. */
    async function requestJson(path, init) {
      const response = await fetch(path, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...init,
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        payload = undefined
      }
      if (!response.ok || payload === undefined || payload.ok !== true) {
        const error = new Error(payload?.error?.message ?? `HTTP ${String(response.status)}`)
        error.code = payload?.error?.code
        error.status = response.status
        throw error
      }
      return payload
    }

    /** Localized explanation for one Host error code. */
    function updateErrorText(t, error) {
      switch (error?.code) {
        case 'not-found': return t('dialog.error.notFound')
        case 'missing-directory': return t('dialog.error.missing')
        case 'not-directory': return t('dialog.error.notDirectory')
        case 'duplicate-path': return t('dialog.error.duplicate')
        case 'unsupported': return t('dialog.error.unsupported')
        case 'forbidden': return t('dialog.error.forbidden')
        case 'migrate-failed': return t('dialog.error.migrateFailed')
        case 'state-save-failed': return t('dialog.error.stateSaveFailed')
        default:
          return t('dialog.error.generic', { message: error instanceof Error ? error.message : String(error) })
      }
    }

    /**
     * Render the management dialog owned by the `shell.overlay` entry.
     * @param props - snapshot store, actions, and the locale translate seat.
     * @returns the dialog, or null when no workspace is being managed.
     */
    function ManagerDialog({ dialog, close, pickFolder, applyPath, t }) {
      const state = useSnapshot(dialog)
      const primaryRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const open = state !== null
      const phase = state?.phase ?? 'idle'

      React.useEffect(() => {
        if (!open) return undefined
        const previous = document.activeElement
        return () => {
          if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
        }
      }, [open])

      React.useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && phase !== 'applying' && phase !== 'picking') {
            event.preventDefault()
            close()
            return
          }
          if (event.key !== 'Tab') return
          const panel = panelRef.current
          if (panel === null) return
          const focusable = [...panel.querySelectorAll(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
          )].filter(node => node instanceof HTMLElement && node.offsetParent !== null)
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, [open, phase, close])

      React.useEffect(() => {
        if (!open) return
        // After a pick, focus the panel rather than the primary button so a
        // Return that closed the native chooser cannot also apply the change.
        if (state?.nextPath !== null) panelRef.current?.focus()
        else primaryRef.current?.focus()
      }, [open, phase, state?.nextPath])

      if (state === null) return null

      const tone = state.status === 'ok' ? 'ok' : state.status === 'missing-dir' ? 'missing' : 'idle'
      const statusLabel = state.status === 'ok'
        ? t('dialog.statusOk')
        : state.status === 'missing-dir'
          ? t('dialog.statusMissing')
          : t('dialog.statusUnknown')
      const hasNext = state.nextPath !== null

      const footer = hasNext
        ? [
            h('button', {
              key: 'cancel',
              type: 'button',
              className: 'dsh-wfm-button',
              disabled: phase === 'applying' || phase === 'picking',
              onClick: close,
            }, t('dialog.cancel')),
            h('button', {
              key: 'repick',
              type: 'button',
              className: 'dsh-wfm-button',
              disabled: phase === 'applying' || phase === 'picking',
              onClick: () => { void pickFolder() },
            }, t('dialog.repick')),
            h('button', {
              key: 'apply',
              ref: primaryRef,
              type: 'button',
              className: 'dsh-wfm-button',
              'data-variant': 'primary',
              disabled: phase === 'applying' || phase === 'picking',
              onClick: () => { void applyPath() },
            }, phase === 'applying' ? t('dialog.applying') : t('dialog.apply')),
          ]
        : [
            h('button', {
              key: 'close',
              type: 'button',
              className: 'dsh-wfm-button',
              disabled: phase === 'picking',
              onClick: close,
            }, t('dialog.close')),
            h('button', {
              key: 'pick',
              ref: primaryRef,
              type: 'button',
              className: 'dsh-wfm-button',
              'data-variant': 'primary',
              disabled: phase === 'picking',
              onClick: () => { void pickFolder() },
            }, phase === 'picking' ? t('dialog.picking') : t('dialog.pick')),
          ]

      return h('div', {
        className: 'dsh-wfm-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && phase !== 'applying' && phase !== 'picking') close()
        },
      },
      h('div', {
        ref: panelRef,
        className: 'dsh-wfm-panel',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'dsh-wfm-title',
        tabIndex: -1,
        onMouseDown: event => event.stopPropagation(),
      },
      h('button', {
        type: 'button',
        className: 'dsh-wfm-close',
        'aria-label': t('dialog.close'),
        disabled: phase === 'applying' || phase === 'picking',
        onClick: close,
      }, '×'),
      h('div', { className: 'dsh-wfm-title', id: 'dsh-wfm-title' }, t('dialog.title')),
      h('div', { className: 'dsh-wfm-subtitle' }, state.displayTitle),
      h('div', { className: 'dsh-wfm-section' },
        h('div', { className: 'dsh-wfm-label' }, t('dialog.currentLabel')),
        h('div', { className: 'dsh-wfm-path' }, state.currentPath === '' ? '—' : state.currentPath),
        h('div', { className: 'dsh-wfm-status' },
          h('span', { className: 'dsh-wfm-dot', 'data-tone': tone, 'aria-hidden': true }),
          h('span', {}, statusLabel)
        ),
      ),
      hasNext
        ? h('div', { className: 'dsh-wfm-section' },
            h('div', { className: 'dsh-wfm-label' }, t('dialog.nextLabel')),
            h('div', { className: 'dsh-wfm-path dsh-wfm-next' }, state.nextPath)
          )
        : null,
      h('div', {
        className: state.status === 'missing-dir'
          ? 'dsh-wfm-hint dsh-wfm-warning'
          : 'dsh-wfm-hint',
      },
      state.status === 'missing-dir'
        ? t('dialog.missingHint')
        : t('dialog.hint')),
      state.error === null
        ? null
        : h('div', { className: 'dsh-wfm-error', role: 'alert' }, state.error),
      h('div', { className: 'dsh-wfm-footer' }, footer))
      )
    }

    return {
      inject: ['contextMenus', 'slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workspace-folder-manager: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.effect(() => {
          document.getElementById(STYLE_ID)?.remove()
          const style = document.createElement('style')
          style.id = STYLE_ID
          style.textContent = CSS
          document.head.appendChild(style)
          return () => { style.remove() }
        }, 'workspace-folder-manager: styles')

        /** workspaceId -> { path, title, status, sessionCount } from the latest Host answer. */
        const infos = new Map()
        const dialog = createStore(null)
        let inFlight = null
        let warned = false
        let observer = null
        let observedRegion = null
        let frame = 0

        /** Paint the missing-folder attribute and its hover title onto current rows. */
        function applyMarks() {
          const title = t('status.badgeTitle')
          for (const row of document.querySelectorAll(ROW_SELECTOR)) {
            const key = row.getAttribute('data-row-key') ?? ''
            if (!key.startsWith(ROW_PREFIX)) continue
            const workspaceId = key.slice(ROW_PREFIX.length)
            const info = infos.get(workspaceId)
            const missing = info?.status === 'missing-dir'
            const ownedTitle = row.getAttribute(TITLE_ATTRIBUTE)

            if (missing) {
              if (row.getAttribute(ROW_ATTRIBUTE) !== 'true') row.setAttribute(ROW_ATTRIBUTE, 'true')
              if (ownedTitle !== title) {
                row.setAttribute(TITLE_ATTRIBUTE, title)
                row.setAttribute('title', title)
              }
            } else {
              if (row.hasAttribute(ROW_ATTRIBUTE)) row.removeAttribute(ROW_ATTRIBUTE)
              if (ownedTitle !== null) {
                if (row.getAttribute('title') === ownedTitle) row.removeAttribute('title')
                row.removeAttribute(TITLE_ATTRIBUTE)
              }
            }
          }
        }

        /** Keep an open dialog in step with a newer Host answer without discarding a picked path. */
        function syncDialog() {
          const state = dialog.getSnapshot()
          if (state === null || state.phase === 'applying') return
          const info = infos.get(state.workspaceId)
          if (info === undefined) return
          if (state.currentPath === info.path && state.status === info.status && state.sessionCount === info.sessionCount) return
          dialog.set({
            ...state,
            currentPath: info.path,
            status: info.status,
            sessionCount: info.sessionCount,
          })
        }

        /** Read every Workspace's live folder status from the Host. */
        async function refresh() {
          if (inFlight !== null) return inFlight
          inFlight = (async () => {
            try {
              const payload = await requestJson(STATUS_PATH)
              infos.clear()
              for (const item of payload.workspaces ?? []) {
                if (item !== null && typeof item === 'object' && typeof item.workspaceId === 'string') {
                  infos.set(item.workspaceId, item)
                }
              }
              warned = false
              applyMarks()
              syncDialog()
            } catch (error) {
              if (!warned) {
                warned = true
                console.warn('[workspace-folder-manager] could not read folder status:', error)
              }
            } finally {
              inFlight = null
            }
          })()
          return inFlight
        }

        /** Coalesce sidebar mutations into one paint per frame. */
        function scheduleApply() {
          if (frame !== 0) return
          frame = window.requestAnimationFrame(() => {
            frame = 0
            applyMarks()
          })
        }

        /** Attach the row-rebuild observer to the current sidebar region. */
        function ensureObserver() {
          const region = document.querySelector(REGION_SELECTOR)
          if (region === null) {
            if (observer !== null) {
              observer.disconnect()
              observer = null
              observedRegion = null
            }
            return
          }
          if (region === observedRegion) return
          observer?.disconnect()
          observedRegion = region
          observer = new MutationObserver((records) => {
            for (const record of records) {
              if (record.type === 'childList') {
                scheduleApply()
                return
              }
            }
          })
          observer.observe(region, { childList: true, subtree: true })
          scheduleApply()
        }

        ctx.effect(() => {
          const kick = () => {
            ensureObserver()
            void refresh()
          }
          const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') kick()
          }, POLL_MS)
          const onVisibility = () => {
            if (document.visibilityState === 'visible') kick()
          }
          const onFocus = () => { kick() }
          document.addEventListener('visibilitychange', onVisibility)
          window.addEventListener('focus', onFocus)
          const initial = window.setTimeout(kick, 400)
          return () => {
            window.clearInterval(timer)
            window.clearTimeout(initial)
            document.removeEventListener('visibilitychange', onVisibility)
            window.removeEventListener('focus', onFocus)
            observer?.disconnect()
            observer = null
            observedRegion = null
            if (frame !== 0) {
              window.cancelAnimationFrame(frame)
              frame = 0
            }
          }
        }, 'workspace-folder-manager: status polling')

        ctx.effect(() => ctx.locale.subscribe(() => {
          applyMarks()
          scheduleApply()
        }), 'workspace-folder-manager: locale repaint')

        /** Open the dialog for one captured workspace target. */
        function openManager(target) {
          const info = infos.get(target.workspaceId)
          dialog.set({
            workspaceId: target.workspaceId,
            displayTitle: target.displayTitle || info?.title || '',
            currentPath: info?.path ?? target.path ?? '',
            status: info?.status ?? 'unknown',
            sessionCount: info?.sessionCount ?? null,
            nextPath: null,
            phase: 'idle',
            error: null,
          })
          void refresh()
        }

        function closeDialog() {
          dialog.set(null)
        }

        /** Open the desktop bridge's native chooser, falling back to the Host remote picker. */
        async function pickFolder() {
          const state = dialog.getSnapshot()
          if (state === null || state.phase === 'applying' || state.phase === 'picking') return
          dialog.set({ ...state, phase: 'picking', error: null })
          try {
            const bridge = globalThis.__DSH_DIRECTORY_PICKER__
            const selected = bridge !== undefined && typeof bridge.pick === 'function'
              ? await bridge.pick()
              : await ctx.uiWorkspace.pickDirectory()
            const latest = dialog.getSnapshot()
            if (latest === null || latest.workspaceId !== state.workspaceId) return
            if (selected === null || selected === undefined) {
              dialog.set({ ...latest, phase: 'idle' })
              return
            }
            dialog.set({ ...latest, phase: 'idle', nextPath: selected, error: null })
          } catch (error) {
            const latest = dialog.getSnapshot()
            if (latest === null) return
            dialog.set({ ...latest, phase: 'idle', error: t('dialog.pickFailed') })
            console.warn('[workspace-folder-manager] directory picker failed:', error)
          }
        }

        /** Persist the chosen association and refresh both surfaces. */
        async function applyPath() {
          const state = dialog.getSnapshot()
          if (state === null || state.nextPath === null || state.phase === 'applying') return
          dialog.set({ ...state, phase: 'applying', error: null })
          try {
            const payload = await requestJson(UPDATE_PATH, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ workspaceId: state.workspaceId, path: state.nextPath }),
            })
            if (payload.workspace !== undefined) infos.set(payload.workspace.workspaceId, payload.workspace)
            applyMarks()
            dialog.set(null)
            if (payload.changed === false) {
              ctx.contextMenus.notify(t('toast.unchanged'), true)
            } else {
              const before = state.sessionCount ?? 0
              ctx.contextMenus.notify(
                before > 0 ? t('toast.updatedWithSessions', { n: before }) : t('toast.updated'),
                true,
              )
            }
            void refresh()
          } catch (error) {
            const latest = dialog.getSnapshot()
            if (latest === null) return
            dialog.set({ ...latest, phase: 'idle', error: updateErrorText(t, error) })
          }
        }

        ctx.effect(() => ctx.contextMenus.register({
          id: 'workspace-folder-manager.manage',
          target: 'workspace',
          // After open-in-app (200) and workspace.archiveAllSessions (250), before delete (300).
          order: 260,
          resolve: target => [{
            id: 'manage',
            label: t('menu.manage'),
            icon: { key: 'workspace-folder-manager.manage' },
            run: () => { openManager(target) },
          }],
        }), 'workspace-folder-manager: workspace menu action')

        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: 'workspace-folder-manager.manage',
        }, ManageFolderIcon))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'workspace-folder-manager.dialog',
          locale: NS,
          inject: () => ({ dialog, close: closeDialog, pickFolder, applyPath }),
        }, ManagerDialog))
      },
    }
  },
})
