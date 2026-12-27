# pins

A Claude Code plugin that pins assistant replies to a side pane, so a list of
questions the agent needs answered doesn't get buried as you work through it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install pins --marketplace binerbuddy/claude-pins
```

Or from a shell:

```
claude plugin install pins --marketplace binerbuddy/claude-pins
```

## Use

- **📌 on a reply**: hover a reply and click the `📌 pin` in its top-right
  corner (fullscreen layout, which reports the mouse). A pinned reply keeps a
  visible `📌 unpin`.
- **`/pin [n]`**: pin the last reply, or the nth from last.
- **`/pins`**: open the Pins pane. `/pins clear` removes done pins,
  `/pins clear all` removes every pin.

In the pane each pin shows the full reply with `[ ]` to mark it done,
`goto` to scroll the transcript back to the original reply, and `unpin`.
`goto` shows only while that reply is in the current chat.
`clear all` at the top removes every pin, after a yes/no. Done pins collapse to one line under "Done (n)".

Pins are kept per session: a restart, `--resume`, or `/resume` brings them back,
and the pane reopens while any pin is still open. `/clear` keeps them too, without
`goto`, as their replies are gone; the session you cleared keeps its own copy,
which returns with its `goto`s if you resume it. Other sessions, new ones, and a
`/branch` start with none of them.

In the fullscreen layout the pane docks beside the transcript from 110
columns; on the main screen it opens above the prompt.

## To-dos

Off by default. In sessions started in one directory you choose, the agent gets
a tool to put to-dos that need you at the top of the Pins pane, above the pins.

- Each to-do has a title and, indented below it, details in Markdown. `copy`
  over a code block copies it exactly.
- `[ ]` marks a to-do done and collapses it under "Done (n)"; `[x]` reopens it.
- `ignore` sets a to-do aside, for one you will handle later in another place. It
  moves to a dim "Ignored (n)" group, collapsed until you press `show`;
  `restore` there reopens it. Only you can ignore or restore a to-do. Ignored
  ones alone don't open the pane.
- Ticks and ignores reach the agent as a short note with your next prompt, once
  each. It is told that an ignored to-do is neither done nor declined, and not
  to remind you of it. Neither starts a turn.
- To-dos are kept across `/clear`, restarts, and new sessions in that directory.
  `/pins clear` and `/pins clear all` leave them alone; the agent removes them.
- Other sessions, subdirectories, and headless (`-p`) runs get no tool, section,
  or note.

Turn it on in `/config`, or in `~/.claude/settings.json`:

```json
{
  "pluginConfigs": {
    "pins@claude-pins": {
      "options": { "todosDirectory": "~/work/helper", "todosTitle": "For you" }
    }
  }
}
```

`todosTitle` is the heading; it defaults to "To-dos". The tool is
`mcp__pins__todos`, if you want a permission rule for it. An added to-do opens
the pane without taking the keyboard. As with any pane a plugin opens unasked,
that needs 144 columns, or 110 once you have opened the pane yourself.

There are no to-dos in Codex.

## Codex

The same repo is a Codex plugin. Codex plugins can't draw panes, so it works
differently there:

- A `Stop` hook logs each reply.
- Send `$pins` to open the viewer in a herdr split beside the Codex pane
  (the prompt is caught by a hook, so no model turn is spent).
- In the viewer: enter pins or unpins, ctrl-d marks done, tab switches between
  pinned and all replies, esc closes. It updates as new replies arrive.

Install:

```
codex plugin marketplace add binerbuddy/claude-pins
codex plugin add pins@claude-pins
```

Approve the plugin's hooks when Codex asks. Needs herdr, fzf and jq; glow or
bat render the markdown if present. Outside herdr, run the viewer yourself:
`<plugin root>/codex/bin/pins view <session id>`.

There's no 📌 on replies and no goto in Codex: it has no extension point for
either.

## Develop

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

## License

MIT
