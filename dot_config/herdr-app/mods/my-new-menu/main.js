import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, home, knownAgents, run, openOverlay, closeOverlay, props, pickFolder, shared, setShared } from "herdr";

// The sidebar's new-session menu (cloned from new-menu). Opened from a folder group's + in
// my-agents with props { folder, newIn }, or from the Agents header's + after the folder
// picker. Everything starts in that folder: a plain terminal, or any installed agent
// (Claude Code, Codex, ...) run directly, no shell first. newIn "space" (default): each one
// is its own space; "tab": a tab in the shown space. Keys: 1-9 start that agent, t a terminal.

// The last agents this computer reported, shown at once while knownAgents() checks again.
// Same key as the shipped new-menu, so both share the cache.
const KNOWN = "new-menu.agents";

const short = (p) => (p === home() ? "~" : p.startsWith(home() + "/") ? "~" + p.slice(home().length) : p);

export default class NewSessionMenu extends View {
  init(_props, cx) {
    this.folder = props()?.folder ?? null;
    this.agents = shared(KNOWN)?.[""] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => {
      try {
        this.agents = await knownAgents({});
        setShared(KNOWN, { ...shared(KNOWN), [""]: this.agents });
      } catch { this.failed = true; }
      cx.notify();
    });
  }

  // agent: the knownAgents() entry, or null for a plain terminal.
  start(argv, name, agent = null) {
    const folder = this.folder;
    if (!folder) return;
    closeOverlay(props().overlay);
    // Herdr types an agent into an interactive shell, which stays after the agent exits.
    // `exec` makes the agent replace that shell: when it exits, its terminal ends and the
    // pane (and a one-pane space) closes. Agents must be programs, not shell functions.
    const extra = argv ? { argv: ["exec", ...argv] } : {};
    // The sidebar shows the new session under Agents ("starting") until it reports a
    // status, instead of under Shells: it claims the first new pane that wasn't here now.
    if (agent) {
      const pending = (shared("sessions.pending") ?? []).filter((r) => Date.now() - r.at < 30000);
      pending.push({ at: Date.now(), before: panes().map((p) => p.pane), program: { key: agent.key, name: agent.name, icon: agent.icon, tint: agent.tint, agent: true } });
      setShared("sessions.pending", pending);
    }
    if (props()?.newIn === "tab") run("tab.new", { folder, ...extra, ...(name ? { name } : {}) });
    else run("space.new", { folder, ...extra });
  }

  // Another folder: the system picker, then the menu stays open on the new one.
  choose(cx) {
    cx.spawn(async (cx) => {
      const f = await pickFolder({ prompt: "Start a session in" });
      if (f) this.folder = f;
      this.handle.focus();
      cx.notify();
    });
  }

  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected)))
      .on_click((_e, cx) => { if (enabled) action(cx); })
      .child(icon).child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().text_size(11).text_color(t.dim).child(hint));
  }

  render() {
    const t = theme();
    const ok = Boolean(this.folder);
    const space = spaces().find((s) => s.active);
    const installed = this.agents.filter((a) => a.installed);
    const choices = this.failed ? installed : [...installed, ...this.agents.filter((a) => !a.installed).slice(0, 2)];
    return v_flex().min_h(0).w_full().h(Math.min(491, 178 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-session-menu").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        if (e.key === "t" && ok) { cx.stop_propagation(); return this.start(null); }
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (!agent || !ok) return;
        cx.stop_propagation();
        this.start(agent.run, agent.name, agent);
      })
      // Where it starts; the full path on hover.
      .child(div().px(9).pt(5).pb(1).text_size(11).text_color(t.dim).child("New session in"))
      .child(div().id("nsm-folder").px(9).pb(6).truncate().font_medium().text_color(ok ? t.foreground : t.dim)
        .when(ok, (el) => el.tooltip(this.folder)).child(ok ? short(this.folder) : "No folder chosen"))
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", () => this.start(null), "T", ok))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child("Start an agent"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(choices.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => this.start(a.run, a.name, a), a.installed ? (i < 9 ? String(i + 1) : "") : "not installed", a.installed && ok)))
        .when(this.failed || this.agents.length === 0, (el) => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not check installed agents" : "Checking installed agents…"))))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(this.row("choose", svg("mods/workspace-chrome/folder.svg").size(14), "Choose another folder…", (cx) => this.choose(cx)))
      .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), "New worktree…", () => {
        closeOverlay(props().overlay);
        openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space?.id, folder: this.folder, action: "new" } });
      }, "", ok && Boolean(space)));
  }
}
