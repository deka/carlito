<div align="center">

<img src="./docs/favicon.svg" alt="" width="80">

# Carlito

**Everything you need, nothing in the way.**<br>
The AI-assisted workspace.

[![Latest release](https://img.shields.io/github/v/release/deka/carlito?label=release)](https://github.com/deka/carlito/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platform: Linux](https://img.shields.io/badge/platform-Linux-informational)](#install)
[![Agents](https://img.shields.io/badge/agents-Claude_Code_%C2%B7_Codex_%C2%B7_Gemini_CLI_%C2%B7_OpenCode-8a6fdf)](#comment-anything-your-agent-takes-it-from-there)

**[⬇ Download](https://github.com/deka/carlito/releases/latest)** · **[Website](https://deka.github.io/carlito/)** · **[Guide](https://deka.github.io/carlito/guide.html)**

![Carlito demo: press Ctrl+Alt+C, select a button in the preview, dictate a comment, and the agent moves the button](./assets/carlito-demo.gif)

**Select anything, say what you want, your agent does it.**<br>
Then review its work the way you'd review a colleague's. No prompts to write, no context to copy-paste.

You don't need to be a developer. You need to know what you want.

No chat · No account · No extensions · No telemetry

</div>

## Comment anything, your agent takes it from there

**Select and comment.** Highlight a sentence, a paragraph or a block of code, in a file or in a Markdown preview. A bubble opens: write what you want and press `Enter`. Your agent receives the comment along with exactly what you pointed at.

**If you can see it, you can talk about it.** Press `Ctrl+Alt+C` and drag over any area of the screen: an image, a diagram, a rendered page, a misaligned button. Your agent sees what you see.

**Talk instead of typing.** Dictate your comment, read it back, then send. Dictation works offline, on your machine, so what you say stays private; local models such as Parakeet are supported ([setup](https://deka.github.io/carlito/guide.html#dictation)).

**One at a time or as a full review.** Send each comment right away, or collect a whole round of comments and send them together.

**No chat to babysit.** Every comment keeps a simple status: ✓ when it's handled, ? when the agent needs a decision, with its question right under your comment. Let the agent work freely, or have it ask before acting.

**Bring your own AI.** Claude Code, Codex, Gemini CLI, OpenCode and every agent compatible with ACP are supported; any command-line agent runs in the built-in terminal.

Today you comment code, Markdown documents and anything on screen. Next: every kind of text you write with AI.

## Everything else you need

- **See the real thing.** Markdown switches between source, preview and a rich editor. HTML, SVG, PDF and images open as previews.
- **See what changed.** Your agent's changes are marked in the margin. Save a version (commit), pull and push without leaving the window.
- **A built-in terminal.** Terminal tabs with your usual shell, to run Claude Code, Codex, Aider or any command-line tool.
- **A real editor.** The editor inside VS Code: draggable tabs, splits, workspace-wide find and replace, themes, `Ctrl+P` and `Ctrl+Shift+P`.
- **Language intelligence.** Completion, errors, go to definition and rename, out of the box for TypeScript, JavaScript and JSON.
- **Dev containers.** Reopen a folder inside its dev container.
- **Room for your work.** No menu bar, no title bar. Recent folders wait on the welcome screen.
- **Stays up to date.** Installed from the `.deb`, Carlito updates itself.

## What you don't get

No chat window, no marketplace, no extension system, no account, no project files, no telemetry. If something does not help you and your AI build, review and fix your work, it does not belong here.

## Install

Download the latest package from the [Releases page](https://github.com/deka/carlito/releases).

On Debian / Ubuntu:

```sh
sudo apt install ./carlito_<version>_amd64.deb
```

On other Linux distributions:

```sh
tar xzf carlito-<version>.tar.gz
./carlito-<version>/carlito
```

On macOS or Windows? Give a 👍 to the [macOS](https://github.com/deka/carlito/issues/39) or [Windows](https://github.com/deka/carlito/issues/40) request: the most requested platform comes next.

## Getting started

Start Carlito from the applications menu, or from a terminal:

```sh
carlito            # open the current directory
carlito ~/project  # open a folder
```

Running `carlito` again opens another window in the same app; each window has its own folder.

Then:

1. `Ctrl+,` opens the settings. Set your **Agent command**, for example `claude-agent-acp`, `codex-acp` or `opencode acp`. Commenting turns on as soon as an agent is set ([details](https://deka.github.io/carlito/guide.html#agent)).
2. Select something and comment it, or press `Ctrl+Alt+C` to comment any area of the screen.
3. `Ctrl+Shift+G` shows what changed, ready to save as a version.
4. `Ctrl+P` jumps to a file, `Ctrl+Shift+P` finds any command, `Ctrl+Shift+T` opens a terminal.

## Learn more

The [Carlito guide](https://deka.github.io/carlito/guide.html) covers connecting your agent, commenting, setting up dictation and every keyboard shortcut.

## Like it? Star it

If Carlito is useful to you, please [give it a ⭐ on GitHub](https://github.com/deka/carlito): it truly encourages the people who maintain it.

## Thanks

Thanks to [@rumpl](https://github.com/rumpl) for creating [Carlo](https://github.com/rumpl/carlo), which made Carlito possible.
