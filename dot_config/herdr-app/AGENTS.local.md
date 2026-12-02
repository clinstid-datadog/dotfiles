# Local setup notes

## Layout: my-main (clone of main)

The shown layout is `my-main`, cloned from shipped `main` (0.1.18). Its only change: the `agents` block uses `my-agents` instead of `agents`.

## Mod: my-agents (clone of agents)

Agent rows in the sidebar show the session description (the agent's terminal title) on multiple lines instead of truncating it. Rows use `min_h(30)` + `py(6)` + `items_start()` instead of a fixed `h(30)`. The icon, timer, pin and status dot sit in 18px top-aligned boxes so they line up with the first text line. In Priority/Pinned views the space name stays on one line and the description wraps below it.

## Layout: sessions (personal, the one in use)

`layouts/sessions.json` is `my-main` without the Spaces block: the sidebar is only the Agents list (`my-agents`), with props `{ "sortKey": "sessions.sort", "sort": "folder" }`. The person works by session, not by space; their spaces usually share one folder, so space names were all the same. New spaces: `cmd-n`.

The tab bar (`tabs` block) is `"hidden": true` in this layout: the person wants session functionality in the sidebar, not the tab bar. Plain shell tabs (no agent status) don't appear in the Agents list, so they're only reachable by keys (`tab.next`) while the bar is hidden; `layout.toggle {id: "tabs"}` brings it back.

New sessions come from the sidebar via `mods/my-new-menu` (clone of the shipped `new-menu`, the old tab bar's + menu): Terminal, every installed agent from `knownAgents()` (Claude Code, Codex, Pi, Gemini, ...; keys 1-9, `t` for Terminal), Choose another folder…, New worktree…. Each starts in the menu's folder, run directly (no shell first), as a new space. Opened by the + on every folder group header (always visible, not on hover; that folder) and by the + in the Agents header (the focused session's folder). Agents block prop `newIn` (`"space"` default, or `"tab"`) is passed through to the menu; `agentArgv` is no longer used.

`my-agents` has a third sort, "Grouped by folder": groups by each agent's live folder (pane cwd, else terminal cwd), header = folder's last part ("~" for home; parent added when two folders share a name; full path in the tooltip), folders A-Z, most urgent then most recent inside each. `props.sortKey` gives a layout its own shared sort key so it doesn't change my-main's `agents.sort`; `props.sort` is the default.

New sessions open as their own space (`newIn: "space"`); the person chose this on 2026-12-02.

my-agents also has a **Shells** section at the bottom: terminal panes with no agent (no status, not `program.agent`, not a sub-agent), so plain terminals stay reachable with the tab bar hidden. A shell row is named by its folder with the shell on the right ("Notes · zsh"); another program by its name with the folder on the right. Click focuses the pane; the header folds it like other groups.

Every agent and shell row has an always-visible dim × (`closeButton`). Something still running (working/blocked agent, a non-shell program) needs a second click ("Close?" for 3 s). `closePane` picks the command: `pane.close` if the tab has other panes, else `tab.close {confirmed}` if the space has other tabs, else `space.close {confirmed}` (tested: `pane.close` on a space's last pane is refused with "pass confirmed: true").

Agent rows close gracefully (`gracefulClose`): `hc interrupt` if working/blocked, then `hc keys <t> ctrl+u / e x i t enter` (the quit command from `EXIT_COMMAND`: claude `/exit`, codex `/exit`, gemini `/quit`; others are hung up), wait up to 8 s, then `closePane` if a pane is still there (a pre-`exec` session leaves its shell; an agent that didn't quit gets the hangup). The row shows "Closing…" meanwhile. Don't use `hc send` for slash commands: it wraps text in `<hc from="tN">…</hc>`, so Claude answers it as a message (tested). `ctrl+u` clears an unsent single-line draft first (tested). Plain hangup close, for reference: herdr-core sends HUP and TERM together, then SIGKILL about 1 s later (tested with a trap script).

Agents from my-new-menu start as `argv: ["exec", ...agent.run]`. Herdr types argv into an interactive login shell (`zsh -l`) that otherwise stays after the agent exits; with `exec` the agent replaces the shell, so exiting it ends the terminal and closes the one-pane space (tested with `exec sleep 5`). This requires the agent to be a program, not a shell function (claude, codex, pi, gemini are all programs here).

New sessions don't flash under Shells: my-new-menu appends `{at, before: [pane ids], program}` to shared `"sessions.pending"`, and my-agents shows the first new pane not in `before` (no status yet) as a "starting" Agents row with a spinner until the agent reports (records expire after 30 s). Panes whose program is a known agent but have no status yet are also shown as starting. A launch from outside the menu (e.g. `herdr-app do space.new --argv`) still shows under Shells for its first second, as "exec".

Collapsed sidebar (rail, under 160px): each agent row is its program icon (initial on a tile if none) plus status, never a number; groups are separated by a thin line; Shells follow after a line; a + at the top opens the new-session menu. Hovering a row shows a multi-line tooltip (title; program · folder · machine; status and for how long; Pinned). Tooltips are plain strings in gpui-kit (no custom elements), so the preview is text only.

Header buttons are labelled, not bare icons (the person found bare + and folder icons confusing): "+ New" (new-session menu) and the current grouping's short name with a ▾ ("Folder ▾", the sort menu). Every clickable element gets `.cursor_pointer()`; the person relies on the cursor change to tell what's clickable, so add it to any new control.

Keys (keys.json sections `layout:sessions` and `layout:my-main`, the layouts that show my-agents; elsewhere `cmd-n` stays `space.new`): `cmd-n` = `my-agents.new-like-focused`, a new space in the focused pane's folder and machine running the same agent (looked up in knownAgents by program key, started with `exec`), or a plain shell if the focused pane isn't an agent. `cmd-shift-n` = `my-agents.new-session-dialog`, my-new-menu as a centered dialog starting on the focused folder. Both are mod commands, so they only work while a my-agents copy is shown.

## Mod: my-picker (clone of picker), on cmd+p

`keys.json` binds `cmd-p` to `mod.open:my-picker` (was the shipped `picker`). Rows show each tab's session title (same naming as my-agents: the lead agent's terminal title, cleaned of status glyphs) instead of tab numbers, with the folder name on the right; search matches title, folder name and full path as well as space/tab/program names. Space headings are dropped (one session per space). Search is fuzzy (`fuzzy` / `matchRow`): each space-separated word must appear in order with gaps in some field (title weight 1, folder name 0.85, path/space/tab/program 0.4); adjacent letters, word starts and string start score higher, gaps cost a little. While searching, results are one list sorted by score (ties: needs you, done, working, then as listed), and matched title letters show in the accent color (runs of `whitespace_nowrap` divs: gpui-kit has no `whitespace_pre`, and highlight_range is Markdown TextView only). Test the matcher outside the app with `node ~/tmp/fuzzy-test/run.mjs ~/.config/herdr-app/mods/my-picker/main.js`. Editing keys.json made it the person's own: new default shortcuts from Herdr updates must be added by hand.

## Folders: use panes().cwd, not terminals().cwd

PaneInfo's id field is `pane` (not `id`). For an agent's folder prefer `panes()[i].cwd`: herdr-core's terminal `cwd` can be stale (t6 reported `~` while its Claude process was in ~/Notes, checked with lsof).

## Themes: github-dark / github-light

`themes/github-dark.json` and `themes/github-light.json` match the Obsidian "GitHub Theme" used in the ~/Notes vault (source: `~/Notes/.obsidian/themes/GitHub Theme/theme.css`). The dark one includes the vault's `github-black` snippet (`#010409` backgrounds, `#21262d` borders). The Obsidian theme has no terminal palette, so the 16 ANSI colors are GitHub's Primer terminal colors (GitHub Dark / Light Default). Applied to `my-main` via `app.theme` (light + dark), following the system appearance like Obsidian's "system" setting.

When Herdr ships a new `agents` version, the clone does not update; re-clone and reapply the row change if wanted.
