<div align="center">

<a href="https://deka.github.io/carlito/"><img src="./assets/social-preview.png" alt="Carlito, the AI-assisted workspace. Everything you need, nothing in the way." width="100%"></a>

[![Latest release](https://img.shields.io/github/v/release/deka/carlito?label=release)](https://github.com/deka/carlito/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platform: Linux · macOS](https://img.shields.io/badge/platform-Linux_%C2%B7_macOS-informational)](#install)
[![Agents](https://img.shields.io/badge/agents-Claude_Code_%C2%B7_Codex_%C2%B7_Gemini_CLI_%C2%B7_OpenCode-8a6fdf)](#everything-you-need)

**[⬇ Download](https://github.com/deka/carlito/releases/latest)** · **[Website](https://deka.github.io/carlito/)** · **[Guide](https://deka.github.io/carlito/guide.html)**

### Select anything. Say what you want. Your agent does it.

![Carlito demo: press Ctrl+Alt+C, select a button in the preview, dictate a comment, and the agent moves the button](./assets/carlito-demo.gif)

No prompts to write, no context to copy-paste, no chat to babysit.<br>
You don't need to be a developer. You need to know what you want.

</div>

## How it works

1. **Point at it.** Select a sentence, a block of code or a passage in a Markdown preview. Or press `Ctrl+Alt+C` and drag over any area of the screen: an image, a diagram, a misaligned button.
2. **Say what you want.** Type your comment, or dictate it. Your agent receives it along with exactly what you pointed at.
3. **Review the result.** Each comment shows ✓ when it's handled, or ? with the agent's question right under it when it needs a decision. You review your agent's work the way you'd review a colleague's.

<table>
<tr>
<td width="33%" valign="top"><img src="./assets/shot-comment.png" alt="A comment bubble on a selected function: Rename with clear names"><br><b>1. Point and comment.</b> Select the code, write or dictate what you want.</td>
<td width="33%" valign="top"><img src="./assets/shot-question.png" alt="The comment shows a question mark and the agent's question, with an Answer button"><br><b>2. Answer if it asks.</b> A ? and the agent's question appear right under your comment.</td>
<td width="33%" valign="top"><img src="./assets/shot-changes.png" alt="The renamed function with changed lines marked in the margin and the Source Control panel"><br><b>3. See what changed.</b> Changed lines are marked in the margin, ready to commit.</td>
</tr>
</table>

## Everything you need

<table>
<tr>
<td width="50%" valign="top"><b>Comment anything</b><br>Code, documents, Markdown previews, or any area of the screen. If you can see it, you can talk about it.</td>
<td width="50%" valign="top"><b>Dictation that stays private</b><br>Speak instead of typing. Dictation works offline, on your machine; local models such as Parakeet are supported (<a href="https://deka.github.io/carlito/guide.html#dictation">setup</a>).</td>
</tr>
<tr>
<td valign="top"><b>One comment or a full review</b><br>Send each comment right away, or collect a whole round and send it together. Let the agent work freely, or have it ask before acting.</td>
<td valign="top"><b>Bring your own AI</b><br>Claude Code, Codex, Gemini CLI, OpenCode and every agent compatible with ACP are supported. Any command-line agent runs in the built-in terminal.</td>
</tr>
<tr>
<td valign="top"><b>See the real thing</b><br>Markdown switches between source, preview and a rich editor. HTML, SVG, PDF and images open as previews, not as raw text.</td>
<td valign="top"><b>See what changed</b><br>Everything your agent changed is marked in the margin. Save a version (commit), pull and push without leaving the window.</td>
</tr>
<tr>
<td valign="top"><b>A built-in terminal</b><br>Terminal tabs with your usual shell, to run Claude Code, Codex, Aider or any command-line tool next to your work.</td>
<td valign="top"><b>A real editor</b><br>The editor inside VS Code: draggable tabs, splits, workspace-wide find and replace, themes, quick open (<code>Ctrl+P</code>) and command palette (<code>Ctrl+Shift+P</code>).</td>
</tr>
<tr>
<td valign="top"><b>Language intelligence</b><br>Completion, errors, go to definition and rename, out of the box for TypeScript, JavaScript and JSON.</td>
<td valign="top"><b>Remote folders and dev containers</b><br>Open a folder on another machine over SSH, or reopen a folder inside its dev container.</td>
</tr>
</table>

Today you comment code, Markdown documents and anything on screen. Next: every kind of text you write with AI.

## Nothing in the way

- **No chat window.** Your comments sit on your work, each with its own status.
- **No extensions, no marketplace.** Everything is in the box. Pick your agent once, open a folder, get to work.
- **No account, no telemetry.** Free and open source (MIT).
- **No project files.** A folder is a project. Recent folders wait on the welcome screen.
- **No clutter.** No menu bar, no title bar: the whole window is for your work.
- **No upkeep.** Installed from the `.deb`, Carlito updates itself.

If something does not help you and your AI build, review and fix your work, it does not belong here.

## Install

Download the latest package from the [Releases page](https://github.com/deka/carlito/releases/latest), then, from the folder you downloaded it to:

On Debian / Ubuntu:

```sh
sudo apt install ./carlito_*_amd64.deb
```

On other Linux distributions:

```sh
tar xzf carlito-*.tar.gz
./carlito-*/carlito
```

On macOS, open the `.dmg` for your Mac (`arm64` for Apple Silicon, `x64` for Intel) and drag Carlito to Applications. Carlito is not signed by Apple yet: the first time, macOS refuses to open it. Open **System Settings › Privacy & Security** and click **Open Anyway**, or run:

```sh
xattr -dr com.apple.quarantine /Applications/carlito.app
```

On Windows? Give a 👍 to the [Windows request](https://github.com/deka/carlito/issues/40).

## Getting started

Start Carlito from the applications menu, or from a terminal:

```sh
carlito            # open the current directory
carlito ~/project  # open a folder
carlito ssh://myserver/~/project  # open a folder on another machine (SSH)
```

Running `carlito` again opens another window in the same app; each window has its own folder.

Then:

1. `Ctrl+,` opens the settings. Set your **Agent command**, for example `claude-agent-acp`, `codex-acp` or `opencode acp`. Commenting turns on as soon as an agent is set ([details](https://deka.github.io/carlito/guide.html#agent)).
2. Select something and comment it, or press `Ctrl+Alt+C` to comment any area of the screen.
3. `Ctrl+Shift+G` shows what changed, ready to save as a version.
4. `Ctrl+P` jumps to a file, `Ctrl+Shift+P` finds any command, `Ctrl+Shift+T` opens a terminal.

## Learn more

The [Carlito guide](https://deka.github.io/carlito/guide.html) covers connecting your agent, commenting, remote folders over SSH, setting up dictation and every keyboard shortcut.

## Like it? Star it

If Carlito is useful to you, please [give it a ⭐ on GitHub](https://github.com/deka/carlito): it truly encourages the people who maintain it.

## Thanks

Thanks to [@rumpl](https://github.com/rumpl) for creating [Carlo](https://github.com/rumpl/carlo), which made Carlito possible.
