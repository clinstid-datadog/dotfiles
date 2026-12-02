// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, exec, nextCommand, knownAgents, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, home, pickFolder } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", short: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", short: "Space", icon: "layers" },
  { id: "folder", label: "Grouped by folder", short: "Folder", icon: "folder" },
];
// A layout can keep its own sort (props.sortKey) and start from its own default (props.sort),
// so the sessions layout groups by folder without changing how my-main sorts.
const sortKey = () => props()?.sortKey ?? "agents.sort";
const sortOf = () => SORTS.find((s) => s.id === shared(sortKey())) ?? SORTS.find((s) => s.id === props()?.sort) ?? SORTS[0];

// A folder's group name: its last part ("~" for home). Two folders with the same last part
// (two checkouts called "app") get their parent too, so the headers tell them apart.
function folderLabels(paths) {
  const h = home();
  const base = (p) => (p === h ? "~" : p.split(/[\\/]/).filter(Boolean).at(-1) ?? p);
  const two = (p) => (p === h ? "~" : p.split(/[\\/]/).filter(Boolean).slice(-2).join("/"));
  const count = {};
  for (const p of paths) count[base(p)] = (count[base(p)] ?? new Set()).add(p);
  return new Map([...paths].map((p) => [p, count[base(p)].size > 1 ? two(p) : base(p)]));
}
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Each agent's own quit command, by program key or the app it reports. Others are hung up.
const EXIT_COMMAND = { claude: "/exit", "claude-code": "/exit", codex: "/exit", gemini: "/quit" };
const STATUS_WORD = { working: "Working", blocked: "Needs you", done: "Finished", idle: "Idle" };
const shortPath = (p) => (!p ? "" : p === home() ? "~" : p.startsWith(home() + "/") ? "~" + p.slice(home().length) : p);
// The collapsed rail's hover preview: plain text (Herdr tooltips take a string), one fact per line.
const preview = (...lines) => lines.filter(Boolean).join("\n");

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Panes being closed gracefully (agent asked to quit), shown as "Closing…".
    this.closing = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // Key commands for this mod (keys.json "my-agents.<command>"): cmd+n, cmd+shift+n.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "new-like-focused") await this.newLikeFocused();
        // The new-session menu as a centered dialog: folder (starts on the focused one,
        // "Choose another folder…" to change it) and Terminal or any installed agent.
        else if (c === "new-session-dialog") openOverlay({ mod: "my-new-menu", kind: "dialog", width: 320, height: 491, props: { folder: focused()?.cwd ?? home(), newIn: props()?.newIn ?? "space" } });
        cx.notify();
      }
    });
  }

  // cmd+n: a new space like the focused one. Same folder and machine, and if an agent runs
  // there, the same agent started directly (exec, so exiting it closes the space). A shell
  // or any other program gets a plain shell. Agents come from knownAgents() by program key.
  async newLikeFocused() {
    const f = focused();
    const ps = panes();
    const p = ps.find((x) => x.pane === f?.pane) ?? ps.find((x) => x.terminal && x.terminal === f?.terminal);
    const folder = p?.cwd ?? f?.cwd ?? home();
    const machine = spaces().find((s) => s.id === f?.space)?.machine ?? null;
    const where = { folder, machine: machine ?? "" };
    const prog = p?.program;
    if (!prog?.agent) return run("space.new", where);
    // The new-session menu's cached list first (instant), else ask the shell.
    let agent = (shared("new-menu.agents")?.[machine ?? ""] ?? []).find((a) => a.key === prog.key && a.installed);
    if (!agent) {
      try { agent = (await knownAgents({ on: machine })).find((a) => a.key === prog.key && a.installed); } catch {}
    }
    if (!agent?.run) return run("space.new", where);
    // Show it under Agents while it starts (same record my-new-menu writes).
    const pending = (shared("sessions.pending") ?? []).filter((r) => Date.now() - r.at < 30000);
    pending.push({ at: Date.now(), before: ps.map((x) => x.pane), program: { key: agent.key, name: agent.name, icon: agent.icon, tint: agent.tint, agent: true } });
    setShared("sessions.pending", pending);
    run("space.new", { ...where, argv: ["exec", ...agent.run] });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .cursor_pointer()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared(sortKey(), s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  // The new-session menu (mods/my-new-menu) at the pointer: a terminal or any installed
  // agent, started in `folder`, as its own space (props.newIn "space", the default) or a tab.
  newSessionMenu(folder) {
    openOverlay({ mod: "my-new-menu", kind: "popup", width: 260, height: 491, props: { folder, newIn: props()?.newIn ?? "space" } });
  }

  // Closes a row's pane the way its place needs: the pane if its tab has others, else the
  // tab if its space has others, else the space (confirmed: pane.close of a space's last
  // pane is refused without it). Ends that terminal, and its sub-agents.
  closePane(paneId) {
    const ps = panes();
    const p = ps.find((x) => x.pane === paneId);
    if (!p) return;
    const space = spaces().find((s) => s.tabs.some((tb) => tb.id === p.tab));
    if (ps.filter((x) => x.tab === p.tab).length > 1) run("pane.close", { pane: paneId });
    else if (space && space.tabs.length > 1) run("tab.close", { id: p.tab, confirmed: true });
    else if (space) run("space.close", { id: space.id, confirmed: true });
  }

  // A row's × (always shown, dim). Something still running (a working or blocked agent, a
  // program other than a plain shell) asks first: the × turns into "Close?" for 3 seconds.
  // Closes an agent the way its own quit command would: stop the turn if it's working or
  // waiting on a dialog (hc interrupt = its stop key), type its quit command (hc keys), and
  // wait up to 8 s for it to exit. Then close the pane if anything is left: the shell of a
  // session started before agents ran with `exec`, or an agent that didn't quit (hangup).
  // Agents without a known quit command, and sessions not ready yet, get the hangup close.
  gracefulClose(a, cx) {
    const cmd = EXIT_COMMAND[a.program?.key] ?? EXIT_COMMAND[a.app];
    if (!cmd || a.starting) return this.closePane(a.pane);
    this.closing.add(a.pane);
    cx.notify();
    cx.spawn(async (cx) => {
      const t = a.address;
      // "gone": the pane closed (exec sessions); "shell": the agent quit, its shell is left.
      const after = () => {
        const p = panes().find((x) => x.pane === a.pane);
        return !p ? "gone" : !p.program?.agent && !agents().some((x) => x.address === t) ? "shell" : null;
      };
      const pause = () => exec("sleep", ["0.5"]).catch(() => {});
      try {
        const st = agents().find((x) => x.address === t)?.status;
        if (st === "working" || st === "blocked") await exec("hc", ["interrupt", t, "--timeout", "4"], { timeout: 6000 });
        // Typed as keys, not hc send: send wraps text in an <hc from=...> tag, so the agent
        // reads "/exit" as a message instead of running the command. ctrl+u first clears an
        // unsent draft, so it isn't submitted as "draft/exit" (tested with Claude Code).
        await exec("hc", ["keys", t, "ctrl+u", ...cmd.split(""), "enter"], { timeout: 5000 });
        for (let i = 0; i < 16 && !after(); i++) await pause();
      } catch {}
      if (after() !== "gone") this.closePane(a.pane);
      this.closing.delete(a.pane);
      cx.notify();
    });
  }

  closeButton(t, id, paneId, risky, onClose = null) {
    const armed = this.armed === id;
    if (this.closing.has(paneId)) {
      return h_flex().id(`close-${id}`).flex_none().h(18).px(4).gap(4).items_center().text_size(10.5).text_color(t.dim)
        .tooltip("Asked it to quit; closes in a few seconds either way")
        .child(svg("mods/workspace-chrome/spinner.svg").size(10).flex_none().spin(900))
        .child("Closing…");
    }
    return div()
      .id(`close-${id}`)
      .flex_none()
      .h(18)
      .px(armed ? 6 : 3)
      .rounded(4)
      .flex()
      .items_center()
      .cursor_pointer()
      .text_color(armed ? t.blocked : t.dim)
      .when(armed, (el) => el.bg(t.blocked + "26").text_size(10.5).font_semibold())
      .hover((s) => s.bg(t.hover).text_color(armed ? t.blocked : t.foreground))
      .tooltip(armed ? "Click again to close" : risky ? "Close (it's still running: asks first)" : "Close")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (risky && !armed) {
          this.armed = id;
          cx.timer.after(3000, (cx) => { if (this.armed === id) { this.armed = null; cx.notify(); } });
          cx.notify();
          return;
        }
        this.armed = null;
        if (onClose) onClose(cx);
        else this.closePane(paneId);
        cx.notify();
      })
      .child(armed ? "Close?" : svg("mods/workspace-chrome/x.svg").size(11));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.paneCwd = new Map(panes().map((p) => [p.pane, p.cwd]));
    // Starting agents: a session from the new-session menu (shared "sessions.pending") or a
    // pane already running an agent program, before its first status report. Shown here with
    // a spinner, not under Shells; it becomes a normal row once it reports.
    {
      const agentPanes = new Set(list.map((a) => a.pane));
      const ps = panes();
      const tabSpace = new Map(spaces().flatMap((s) => s.tabs.map((tb) => [tb.id, s])));
      const fp = focused()?.pane;
      const claimed = new Set();
      const starting = [];
      const make = (p, program) => {
        claimed.add(p.pane);
        const s = tabSpace.get(p.tab);
        starting.push({ address: p.terminal, pane: p.pane, tab: p.tab, space: s?.id, space_name: s?.name ?? "", status: "working", title: "", program, pinned: false, seq: 0, focused: fp === p.pane, starting: true });
      };
      const pend = shared("sessions.pending") ?? [];
      this.match ??= new Map();
      const drop = [];
      for (const r of pend) {
        const prev = this.match.get(r.at);
        if (now - r.at > 30000 || (prev && agentPanes.has(prev))) { drop.push(r.at); continue; }
        const before = new Set(r.before);
        const p = ps.find((x) => x.pane === prev) ?? ps.find((x) => x.terminal && !x.mod && !before.has(x.pane) && !agentPanes.has(x.pane) && !claimed.has(x.pane) && !x.status);
        if (!p || agentPanes.has(p.pane)) continue;
        this.match.set(r.at, p.pane);
        make(p, r.program);
      }
      for (const p of ps) if (p.terminal && p.program?.agent && !p.status && !agentPanes.has(p.pane) && !claimed.has(p.pane)) make(p, p.program);
      if (drop.length) setShared("sessions.pending", pend.filter((r) => !drop.includes(r.at)));
      this.starting = new Set(starting.map((a) => a.pane));
      list = [...list, ...starting];
    }
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    // By folder: each agent's live folder (its pane's, else its terminal's), folders
    // alphabetically, and within a folder the most urgent and most recent first.
    const byFolder = sort.id === "folder";
    const folderOf = new Map();
    let dirName = new Map();
    if (byFolder) {
      const paneCwd = new Map(panes().map((p) => [p.pane, p.cwd]));
      const termCwd = new Map(all.map((k) => [k.address, k.cwd]));
      for (const a of list) folderOf.set(a.address, paneCwd.get(a.pane) || termCwd.get(a.address) || "");
      dirName = folderLabels(new Set(folderOf.values()));
      const dir = (a) => dirName.get(folderOf.get(a.address)) ?? "";
      list = [...list].sort((x, y) => dir(x).localeCompare(dir(y), undefined, { sensitivity: "base" }) || folderOf.get(x.address).localeCompare(folderOf.get(y.address)) || rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    }
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(30)
          .mx(6)
          .px(4)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .cursor_pointer()
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .tooltip(preview(
            more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a)),
            [a.program?.name, shortPath(this.paneCwd.get(a.pane)), machine].filter(Boolean).join(" \u00b7 "),
            [STATUS_WORD[a.status], this.since(a) ? `for ${duration(now - this.since(a))}` : null].filter(Boolean).join(" "),
            a.pinned ? "Pinned" : null))
          // The agent's icon (its initial if it has none), then its status.
          .child(h_flex().flex_1().min_w(0).justify_center()
            .child(pic ?? div().size(16).rounded(4).bg(t.raised).text_size(10).font_bold().text_color(t.foreground).flex().items_center().justify_center().child(([...(a.program?.name ?? "?")][0] ?? "?").toUpperCase())))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      // Multi-line: the row grows with its description. Icon and trailing bits sit in
      // 18px boxes at the top so they line up with the first line of text.
      const top = (el) => h_flex().h(18).flex_none().items_center().child(el);
      const wrapped = (s, color) => div().min_w(0).whitespace_normal().text_color(color).child(s);
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .py(6)
        .min_h(30)
        .flex_none()
        .rounded(8)
        .items_start()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(top(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.cursor_pointer().on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic))))
        // With a space name in front (priority, pinned), the space takes the first line
        // and the description wraps below it; otherwise the description itself wraps.
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(full && more
            ? div().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name)
            : wrapped(name, idle ? t.muted : t.foreground))
          .when(full && Boolean(more), el => el.child(wrapped(more, t.dim))))
        .when(Boolean(machine), el => el.child(top(div().text_size(10).text_color(t.dim).child(machine))))
        .when(subs.length > 0, el => el.child(top(fold(a, subs))))
        .when(this.hovered === a.address, el => el.child(top(pin)))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(top(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when)))))
        .child(top(this.status(t, a, byPriority && !isPinned)))
        .child(top(this.closeButton(t, a.address, a.pane, a.status === "working" || a.status === "blocked", (cx) => this.gracefulClose(a, cx))));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const dir = folderOf.get(a.address);
      const id = byPriority ? `sec-${r}` : byFolder ? `dir-${dir}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : byFolder ? dirName.get(dir) || "No folder" : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, path: byFolder ? dir : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).when(Boolean(g.path), (el) => el.tooltip(g.path)).child(g.label))
        .when(byPriority || byFolder || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        // A folder group: + (always shown) opens the new-session menu for that folder.
        .when(Boolean(g.path), (el) => el.child(div()
          .id(`new-${g.id}`)
          .flex_none()
          .p(2)
          .rounded(4)
          .cursor_pointer()
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(`New session in ${g.path}`)
          .on_click((_e, cx) => { cx.stop_propagation(); this.newSessionMenu(g.path); })
          .child(svg("mods/workspace-chrome/plus.svg").size(12))))
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    // Shells: terminal panes with no agent in them (zsh, nvim, a dev server), so nothing on
    // screen is out of reach with the tab bar hidden. Click to go there.
    const here = focused()?.pane;
    const shells = panes().filter((p) => p.terminal && !p.mod && !p.status && !p.program?.agent && !this.listed.has(p.terminal) && !nested.has(p.terminal) && !this.starting.has(p.pane));
    const shellRow = (p) => {
      const dir = !p.cwd ? "" : p.cwd === home() ? "~" : p.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? p.cwd;
      // A shell is named by its folder ("Notes · zsh"); a program by itself ("Neovim · Notes").
      const isShell = p.program?.shell;
      const name = p.name || (isShell ? dir || p.program?.name : p.program?.name || clean(p.title)) || p.terminal;
      const detail = isShell ? p.program?.name : dir;
      if (collapsed) {
        return h_flex()
          .id(`sh-${p.pane}`)
          .h(30)
          .mx(6)
          .px(4)
          .rounded(6)
          .flex_none()
          .items_center()
          .justify_center()
          .cursor_pointer()
          .when(p.pane === here, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .tooltip(preview(name, [detail, shortPath(p.cwd)].filter(Boolean).join(" \u00b7 "), "Shell"))
          .on_click(() => run("pane.focus", { pane: p.pane }))
          .child(icon(p.program, 16, t.muted) ?? svg("icons/shell.svg").size(16).flex_none().text_color(t.muted));
      }
      return h_flex()
        .id(`sh-${p.pane}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .cursor_pointer()
        .when(p.pane === here, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .tooltip(p.cwd ?? "")
        .on_click(() => run("pane.focus", { pane: p.pane }))
        .child(icon(p.program, 16, t.foreground) ?? svg("icons/shell.svg").size(16).flex_none().text_color(t.foreground))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name))
        .when(Boolean(detail), (el) => el.child(div().flex_none().max_w(90).truncate().text_size(11).text_color(t.dim).child(detail)))
        .child(this.closeButton(t, p.pane, p.pane, !isShell));
    };
    const shellGroup = { id: "shells", label: "Shells", status: null, path: null, members: shells };
    // Collapsed: the same groups, icons only, a thin line between groups and before Shells.
    const rule = (id) => div().id(id).h(1).mx(14).my(5).flex_none().bg(t.border);
    const rows = collapsed
      ? [
          ...groups.flatMap((g, gi) => [...(gi ? [rule(`rule-${g.id}`)] : []), ...g.members.flatMap(withKids)]),
          ...(shells.length ? [rule("rule-shells"), ...shells.map(shellRow)] : []),
        ]
      : [
          ...groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]),
          ...(shells.length ? [header(shellGroup), ...(this.folded.has("shells") ? [] : shells.map(shellRow))] : []),
        ];

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().flex_1().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            // Labelled buttons, not bare icons: "+ New" and the current grouping with a ▾.
            .child(
              h_flex()
                .id("ag-new")
                .mr(4)
                .h(22)
                .px(7)
                .gap(4)
                .rounded(6)
                .items_center()
                .cursor_pointer()
                .text_size(11.5)
                .text_color(t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                // Starts on the focused session's folder; the menu can choose another.
                .on_click(() => this.newSessionMenu(focused()?.cwd ?? home()))
                .tooltip("New session: terminal or agent")
                .child(svg("mods/workspace-chrome/plus.svg").size(12).flex_none())
                .child("New"),
            )
            .child(
              h_flex()
                .id("ag-sort")
                .h(22)
                .px(7)
                .gap(4)
                .rounded(6)
                .items_center()
                .cursor_pointer()
                .text_size(11.5)
                .text_color(t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "my-agents", kind: "popup", width: 200, height: 172, props: { sortMenu: true, sortKey: props()?.sortKey, sort: props()?.sort } }))
                .tooltip(`Group agents: ${sort.label}`)
                .child(sort.short)
                .child(svg("mods/workspace-chrome/chevron-down.svg").size(11).flex_none()),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      // Collapsed: + (the new-session menu) above the icons, since the header is hidden.
      .when(collapsed, (el) => el.child(h_flex().h(34).flex_none().items_center().justify_center()
        .child(h_flex().id("ag-new-rail").size(26).rounded(6).items_center().justify_center().cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("New session: terminal or agent")
          .on_click(() => this.newSessionMenu(focused()?.cwd ?? home()))
          .child(svg("mods/workspace-chrome/plus.svg").size(14)))))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .cursor_pointer()
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
