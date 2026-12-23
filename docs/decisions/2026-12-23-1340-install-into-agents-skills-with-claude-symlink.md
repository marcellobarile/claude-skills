---
id: 2026-12-23-1340-install-into-agents-skills-with-claude-symlink
date: 2026-12-23T13:40+01:00
project: -Users-marcello.barile-src-mine-claude-skills
status: active
git_sha: 7100db5
tags: [installer, layout]
---

# Install skills into ~/.agents/skills, symlinked into ~/.claude/skills

## Context
Skill files are read by several agent tools: Claude Code reads `~/.claude/skills/`, while OpenCode, Codex, Gemini CLI and Cursor read the shared `~/.agents/skills/`. Installing only into `~/.claude/skills/` (the previous behaviour) meant every tool needed its own copy of every skill, with the drift that creates. Claude Code does not scan `~/.agents/` (official docs), but it does follow a symlink entry under `~/.claude/skills/` and reads `SKILL.md` from its target. The sibling installer sondalab-ai/skillkit made the same change the same day; this repo mirrors it so both wizards leave the same layout behind.

## Decision
- The real copy of an installed skill lives in `~/.agents/skills/<name>/`; installer and uninstaller use that as their target directory.
- After installing, when `~/.claude` exists the installer asks (clack confirm, default yes) whether to symlink each installed skill into `~/.claude/skills/<name>/`. Refusing creates nothing and reports it; `~/.claude` is detected before anything is written, since a skill's setup would create it and fake the detection.
- Edge cases at a link path: a correct existing link is untouched; a real folder there is the layout this tool replaces, so it is removed and replaced by the link, within the same confirmation; a link pointing elsewhere or a broken link is reported and left untouched, never replaced.
- Uninstall removes the link only when it points at the skill's installed folder. Order per skill: teardown → remove folder → remove link.
- Skill content keeps its internal `~/.claude/skills/<name>` paths (e.g. the copilot-adversarial-review command): they resolve through the symlink.
- Setup/teardown wiring stays Claude-specific (`~/.claude/commands`, `~/.claude/settings.json`); only the skill copy target moved.

## Alternatives considered
- **Copy into both directories** — dropped: two real copies drift apart; one copy plus a symlink keeps a single source of truth.
- **Install into `~/.agents/skills` only, no symlink step** — dropped: Claude Code would never see the skills, and this repo's whole audience is Claude Code users.
- **Default-no confirmation (like the overwrite ask)** — dropped for the link step: the link is the point of installing here, so the confirm pre-fills yes; the overwrite ask keeps default-no because replacing a skill is the risky direction.

## Rationale
- One copy, every tool: matches the shared layout already adopted on the owner's machines (the `agent-setup` bootstrap) and in sondalab-ai/skillkit.
- Claude Code documented behaviour: a symlinked entry under `~/.claude/skills` is read from its target. Known issue [anthropics/claude-code#14836](https://github.com/anthropics/claude-code/issues/14836): the `/skills` listing may miss symlinked skills; they still load and execute.
- Confirmation keeps the installer's never-surprise rule.

## Scope / Impact
- Files: `bin/install.mjs`, `bin/uninstall.mjs`, `lib/skills.mjs`, `test/skills.test.js`, `README.md`
- Areas: install/uninstall layout, Claude Code skill discovery
- Downstream dependencies: skills' internal `~/.claude/skills/<name>` paths keep working through the symlink; no skill setup/teardown in this repo touches skill paths.

## Revert plan
1. Point `TARGET_DIR` back at `~/.claude/skills` in both binaries and drop the link steps.
2. Remove `linkState`/`createLink`/`removeLinkTo`/`linkIntoClaude` from `lib/skills.mjs`.
3. Risks: skills already in `~/.agents/skills` would stop being found by the uninstaller; leftover symlinks in `~/.claude/skills` would point at stale paths.

## Follow-ups
- [x] Mirror of the same decision in sondalab-ai/skillkit (done same day).
- [ ] Watch upstream claude-code #14836 (symlinked skills missing from the `/skills` listing).