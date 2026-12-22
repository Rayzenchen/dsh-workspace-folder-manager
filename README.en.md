# Workspace folder manager (@local/dsh-workspace-folder-manager)

DSH plugin **1.0.2**: **checks whether each workspace's associated folder still exists; shows a red question mark on the workspace folder icon when it is deleted or moved; adds “Manage associated folder” to the workspace “...” menu so you can inspect the path, pick another folder, and switch the workspace's sessions to it.**

![A workspace card connected by a paperclip to an old missing folder and a newly linked folder, showing the rebinding relationship](docs/preview.svg)

## What it does

| Situation | What you see |
|---|---|
| The associated folder still exists | The native workspace row, unchanged |
| The folder was deleted, renamed, moved, or is inaccessible | A red question mark appears at the top-right of the folder icon within about 3 seconds; on hover it follows the hover chevron |
| The folder is restored to the original path | The mark disappears within about 3 seconds |
| Open the workspace “...” menu | “Manage associated folder” appears below “Show in Finder”, above the separator before “Delete workspace” |
| Choose “Manage associated folder” | Current associated folder path and folder status, plus a native folder picker with “Apply change”; the workspace's sessions stay here, and future interactions use the new folder as the default working area |

Polling runs only while the page is visible; returning to the window or focusing it triggers an immediate check.

## Install and use

GitHub: [Rayzenchen/dsh-workspace-folder-manager](https://github.com/Rayzenchen/dsh-workspace-folder-manager).

This directory is a local bundle. Either:

1. UI: Settings → **Plugins** → **Add plugin**, then select this directory;
2. CLI: `dsh plugin --profile <profile> add /path/to/dsh-workspace-folder-manager-plugin`.

Refresh the page after installing. The entry is under any workspace row's “...” menu: **Manage associated folder**.

## Compatibility

- Built for the running DSH **0.3.0-rc.4** (verified against the 0.3.0-rc.4 source).
- Compatible with `@local/dsh-workspace-categories`: it paints CSS cards/order and inserts its own category nodes but does not clone or replace workspace rows; this plugin only writes two `data-*` attributes (`data-dsh-wfm-missing`, `data-dsh-wfm-title`) and a hover title on the row, inserting no nodes.
- Compatible with `@local/dsh-workspace-running-indicator`: the spinner occupies a new 16px cell before the title; this plugin paints the existing folder and hover-chevron cells only, so selectors do not overlap.
- The menu action registers through `ctx.contextMenus`; it does not rewrite the native menu DOM. The icon uses the `contextMenu.icon` slot.

## Known limits

- **What happens to sessions when the association changes**: every session in the workspace switches to the new folder and stays in the original workspace.
  - A running session: the plugin calls DSH's working-directory switch; the session shows a “working directory changed” notice.
  - A saved but unopened session: the plugin appends DSH's official `workspace-root/change` event to the session log (it does not edit the header or file contents).
  - The plugin re-indexes the sessions under the original workspace, so they never fall into “Ungrouped”.
  - The Session header keeps its original cwd by DSH design; the Session list, files, terminals, and prompts use the new working directory.
- **Migration state**: the record lives at `~/.dsh/workspace-folder-manager/repath.json` (or under `DSH_PROFILE_DIR` when the Host environment provides it) and is used to restore membership after a restart; do not delete it. If any session cannot be migrated (for example, another process holds its write lock), the whole association change is cancelled and an error is shown; close that session and retry.
- **How the path is updated**: DSH's public interface has no “change workspace path”. This plugin calls the Workspace entity's own durable mutation path (the same write chain used by title changes) plus the official session persistence and working-directory write paths. If a future DSH removes these internal seams, the plugin reports “this DSH build does not support changing the associated folder” instead of guessing at storage.
- **Desktop picker**: the picker prefers `globalThis.__DSH_DIRECTORY_PICKER__` (DSH Desktop's native chooser) and falls back to `ctx.uiWorkspace.pickDirectory()`. A web deployment that only offers a browse-style picker shows a picker failure.
- **Polling**: every 3 seconds; it is not a filesystem watch, so it is not millisecond-live.
- **Collapsed categories**: a collapsed Workspace category hides its member rows, so the red mark is hidden with them; the category title does not aggregate a red dot yet. Expand the category to see it.
- If a future DSH replaces `data-row-key="workspace:…"` or the folder/chevron class names, the mark stops appearing without errors; the menu action may still work.

## Icon

The plugin-page icon is a 36×36 transparent paperclip/chain-link line drawing, redrawn from the supplied reference. The “Manage associated folder” menu row uses the same paperclip motif, matching DSH's `paperclip-outline` stroke and rotated -45° to sit beside “Rename”, “Show in Finder”, and “Delete workspace”.

## Version history

### 1.0.2

DSH 0.3.0-rc.4 compatibility: declared `engines.dsh: ^0.3.0-rc.4` and re-checked the plugin's seams against the 0.3.0-rc.4 source.

### 1.0.1

DSH 0.3.0-rc.2 compatibility: declared `engines.dsh: ^0.3.0-rc.2` and moved the workspace menu entry to order 260, avoiding the built-in `archiveAllSessions` at 250.

### 1.0.0

First public release: red question mark for a missing folder (folder and hover-chevron states), “Manage associated folder” workspace menu action, paperclip menu icon, native directory picker, path update, session migration (membership preserved and working directory switched), Chinese/English UI copy, localized plugin-page title and detail image.

## License

[MIT](LICENSE)
