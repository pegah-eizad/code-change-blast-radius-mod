# Code Change Blast Radius

A Claude Code mod that ranks how far each code edit reaches. After Claude changes a code file with `Edit`, `Write` or a Bash command (such as `sed` or `cat > file`), a card in the band above the prompt shows a tier icon and the files the latest change can affect.

| Tier | Icon | Meaning |
| --- | --- | --- |
| local | `●` | The changed function, class or constant is used by no other file. |
| contained | `( ● )` | Used only by files in the same folder. |
| shared | `( ( ● ) )` | Used by files in other folders of the same package. |
| atomic | explosion | Used across packages or repos, such as a frontend and a backend. |

In the terminal, the icon is animated: the local dot breathes, rings ripple outward, and atomic bursts. The animation pauses while the window is unfocused and is replaced by the still icon when reduced motion is set.

## How it works

1. It finds the declarations the edit touched, including the function or class that encloses the changed lines.
2. It runs `git grep` for those names. A file only counts if it also mentions the edited module, by file name or by package name.
3. It finds package boundaries from manifest files (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml` and others), so a monorepo's apps and packages count as separate units.

## Separate repos

To include sibling repos, add `.code-change-blast-radius.json` at the edited repo's root:

```json
{ "repos": ["../api", "../web"] }
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install code-change-blast-radius --marketplace pegah-eizad/code-change-blast-radius-mod
```

From a shell:

```
claude plugin install code-change-blast-radius --marketplace pegah-eizad/code-change-blast-radius-mod
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `pegah-eizad/code-change-blast-radius-mod`, then Add plugin.

## Run it locally

```
claude --plugin-dir ~/Desktop/code/code-change-blast-radius-mod
```

## Limits

Matching is by name, so it can miss dynamic calls and links that don't share code, such as an HTTP API between a frontend and a backend. It can also count unrelated uses of a common name.
