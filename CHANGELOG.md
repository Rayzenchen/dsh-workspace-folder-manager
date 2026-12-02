# Changelog

## 1.0.0 — 2026-12-02

First public release.

- Live checks whether each Workspace's associated folder still exists, with a red question mark on both the folder and hover-chevron cells.
- Adds **Manage associated folder** to the Workspace “…” menu, between “Show in Finder” and the separator above “Delete workspace”.
- Shows the current associated folder path and its live status; picks a replacement folder through the Desktop directory bridge.
- Re-associates a Workspace and moves its Sessions to the new folder, keeping them in the original Workspace and making the new folder their working directory.
- Persists migrated Session membership so it survives a restart.
- Compatible with `@local/dsh-workspace-categories` and `@local/dsh-workspace-running-indicator`.
- Localized Chinese/English UI, plugin page, icon, and rebinding diagram.
