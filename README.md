# dotfiles

Personal dotfiles managed with [chezmoi](https://www.chezmoi.io/).

## What's managed

| Files                                                      | Target                                                         |
|------------------------------------------------------------|----------------------------------------------------------------|
| `dot_zshrc`, `dot_zshrc.*`                                 | `~/.zshrc`, `~/.zshrc.{macos,linux,helpers,aliases,dd,tokens}` |
| `dot_gitconfig.tmpl`                                       | `~/.gitconfig`                                                 |
| `dot_gitignore`                                            | `~/.gitignore`                                                 |
| `dot_tmux.conf.tmpl`                                       | `~/.tmux.conf`                                                 |
| `dot_vimrc`, `dot_vimrc-coc`                               | `~/.vimrc`, `~/.vimrc-coc`                                     |
| `dot_p10k.zsh`                                             | `~/.p10k.zsh`                                                  |
| `dot_config/nvim/`                                         | `~/.config/nvim/`                                              |
| `dot_config/btop/`                                         | `~/.config/btop/`                                              |
| `dot_vim/ftplugin/`                                        | `~/.vim/ftplugin/`                                             |
| `dot_claude/`                                              | `~/.claude/` (settings, CLAUDE.md, commands, skills, memory)   |

Files prefixed `private_` are deployed with mode `0600`; `private_` directories (e.g. `private_dot_ssh/`) get `0700`.

## Machine profiles

chezmoi auto-detects the machine type from the OS — no manual configuration needed.

| OS    | `is_workspace` | Applied files                          |
|-------|----------------|----------------------------------------|
| macOS | `false`        | Common + macOS files                   |
| Linux | `true`         | Common + Linux files                   |

> **Note:** The `workspace-` prefix in hostnames like `workspace-chris-linstid-blue` only exists in SSH config. The actual system hostname on a workspace is `chris-linstid-blue`, which is what chezmoi sees.

## Claude Code config

`dot_claude/` manages `settings.json`, `settings.local.json` (templated per machine type), `CLAUDE.md`, `commands/`, `skills/`, `static-app-patterns.md`, and (macOS only, since they encode absolute paths) `~/.claude/projects/*/memory/`. Sync changes like any other dotfile: `chezmoi re-add`, then commit.

Ephemeral Claude Code state (`history.jsonl`, `sessions/`, `plugins/`, `cache/`, etc.) is excluded.

---

## Setup: macOS

### Prerequisites

```sh
brew install chezmoi
```

### First-time setup

```sh
# Clone the repo (if you don't have it already)
git clone git@github.com:clinstid-datadog/dotfiles.git ~/dotfiles

# Initialize chezmoi (auto-detects machine type from hostname)
chezmoi init --source ~/dotfiles

# Preview what chezmoi will change
chezmoi diff

# Apply
chezmoi apply
```

---

## Setup: workspace (Linux)

SSH into the workspace and run:

```sh
git clone git@github.com:clinstid-datadog/dotfiles.git ~/dotfiles
bash ~/dotfiles/install.sh
```

`install.sh` calls `scripts/setup-workspace.sh` which installs system packages, chezmoi, and applies the dotfiles.

---

## Day-to-day usage

### Apply remote changes locally

```sh
chezmoi update          # git pull + chezmoi apply in one command
```

### I edited an installed file — how do I commit it?

This is the most common workflow. For non-templated files (e.g. `~/.config/nvim/`, `~/.zshrc`):

```sh
# 1. Pull the installed changes back into the repo source
chezmoi re-add ~/.config/nvim/   # or whatever file/dir you changed

# 2. Commit and push
cd ~/dotfiles
git add dot_config/nvim/         # repo path uses dot_ prefix
git commit -m "nvim: description of changes"
git push
```

Other machines pick it up with `chezmoi update`.

> **Templated files** (`.tmpl` suffix in the repo — `dot_gitconfig.tmpl`, `dot_tmux.conf.tmpl`, etc.)
> cannot use `chezmoi re-add`. Instead run `chezmoi diff ~/.gitconfig` to see what changed, then
> manually apply those changes to the template file in the repo.

### Add a new file to be managed

```sh
chezmoi add ~/.some-new-config
cd ~/dotfiles
git add -A
git commit -m "add ~/.some-new-config"
git push
```

### Edit a file from the source side

```sh
chezmoi edit ~/.zshrc   # opens repo source file in $EDITOR
chezmoi apply           # deploy to installed location
cd ~/dotfiles
git add dot_zshrc
git commit -m "zsh: description of changes"
git push
```

### Check what's out of sync

```sh
chezmoi diff
chezmoi status
```

### Add a new Claude memory directory to sync

When a new project gets a `memory/` directory you want synced, add it manually:

```sh
chezmoi add ~/.claude/projects/<project-dir>/memory/
cd ~/dotfiles
git add -A && git commit -m "sync: add <project> memory"
git push
```

---

## Repo structure

```
~/dotfiles/
├── .chezmoi.toml.tmpl          # chezmoi config template (auto-detects machine type)
├── .chezmoiignore              # excludes ephemeral files and platform-specific paths
├── .chezmoiremove              # paths chezmoi deletes from machines on apply
├── .chezmoiscripts/            # one-time cleanup scripts
├── scripts/
│   └── setup-workspace.sh      # Linux workspace bootstrap script
├── install.sh                  # entry point (calls setup-workspace.sh)
├── dot_claude/                 # ~/.claude/ managed files
│   ├── settings.json
│   ├── settings.local.json.tmpl
│   ├── CLAUDE.md
│   ├── commands/
│   ├── skills/
│   └── projects/*/memory/
├── dot_config/
│   ├── nvim/                   # neovim config
│   └── herdr-app/              # Herdr config (macOS only)
└── dot_zshrc, dot_gitconfig.tmpl, etc.
```
