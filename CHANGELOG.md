# Changelog

## 1.0.2 — 2026-12-22

- Updated compatibility to DSH 0.3.0-rc.4 (`engines.dsh: ^0.3.0-rc.4`).
- Re-verified the plugin's Host, Client, and DOM/CSS seams against DSH 0.3.0-rc.4; no source logic changes were required.

## 1.0.1 — 2026-12-15

- Updated compatibility to DSH 0.3.0-rc.2 (`engines.dsh: ^0.3.0-rc.2`).
- Moved the workspace context-menu contribution from order 250 to 260 so it no longer shares an order with DSH 0.3.0-rc.2's built-in `workspace.archiveAllSessions` action.

## 1.0.0 — 2026-12-02

First public release.

- Live checks whether each Workspace's associated folder still exists, with a red question mark on both the folder and hover-chevron cells.
- Adds **Manage associated folder** to the Workspace “…” menu, between “Show in Finder” and the separator above “Delete workspace”.
- Shows the current associated folder path and its live status; picks a replacement folder through the Desktop directory bridge.
- Re-associates a Workspace and moves its Sessions to the new folder, keeping them in the original Workspace and making the new folder their working directory.
- Persists migrated Session membership so it survives a restart.
- Compatible with `@local/dsh-workspace-categories` and `@local/dsh-workspace-running-indicator`.
- Localized Chinese/English UI, plugin page, icon, and rebinding diagram.
