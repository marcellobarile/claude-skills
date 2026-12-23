# claude-skills

A collection of skills that I ideated for [Claude Code](https://docs.claude.com/en/docs/claude-code), with an
interactive installer that lets you pick **only the skills you want** and copies them into the
shared skills directory (`~/.agents/skills/`), then symlinks each one into `~/.claude/skills/`
so Claude Code sees it.

## Install

Run the wizard with `npx` (no clone needed):

```bash
npx github:marcellobarile/claude-skills
```

Or clone and run it locally:

```bash
git clone https://github.com/marcellobarile/claude-skills
cd claude-skills
npm install
npm start
```

The installer prints a numbered list of the available skills; type the numbers you want
(`1 3`, `1,3`) or `all`, then Enter. Each chosen skill is copied into
`~/.agents/skills/<folder>/`, named after its folder in `skills/`. If a skill is already
installed, it asks before replacing it (`[y/N]`); the old folder is removed first, so no stale
file survives. A skill folder that is a symbolic link is refused, never written through.

When `~/.claude` exists, the installer then asks (`[y/N]`) whether to symlink each skill into
`~/.claude/skills/<folder>/` — Claude Code does not scan `~/.agents/`, so without the link it
never sees the skill. A real folder sitting at a link path is the layout this tool replaces: it
is removed and replaced by the link, after one confirmation. A link pointing somewhere else is
reported and left untouched, never replaced. When `~/.claude` is absent, the step is skipped
with a note.

Some skills ship extra wiring via a `setup.mjs` — in this catalog, `copilot-adversarial-review`
copies its slash commands into `~/.claude/commands/`. After copying such a skill, the installer
says what that setup adds and asks whether to run it (`[y/N]`). A command file of yours that
differs from the skill's is replaced only with `--yes` or a yes at a second prompt, and is
backed up first; otherwise it is kept and reported. Setup always runs from the catalog's copy,
never from what was already in `~/.agents/skills/`.

Name the skills, or pass `--all`, to skip the list. Without a terminal on stdin (CI, a pipe)
nothing is ever asked: the installer stops before writing anything and names the missing flag.
`--yes` confirms replacing installed skills, creating the Claude symlinks and replacing differing
command files; without it on a non-interactive stdin the symlinks are skipped with a warning.
`--setup` or `--no-setup` decides the wiring.

```bash
npx github:marcellobarile/claude-skills copilot-adversarial-review --setup
npx github:marcellobarile/claude-skills --all --yes --no-setup
```

## Uninstall

Run the uninstaller:

```bash
npm run uninstall
```

It lists the skills currently installed in `~/.agents/skills/`, lets you pick by number, asks
once to confirm (`[y/N]`), then runs each catalog skill's `teardown.mjs` (removing the slash
commands it installed; the code runs from the catalog's copy), deletes the skill directory and
removes the `~/.claude/skills/` link it created. A skill whose teardown fails is kept, so a
rerun can retry it. Recorded user data — e.g. `personal-trainer` training logs under
`~/.claude/personal-trainer/` — is **never** deleted; remove it by hand if you want it gone.

It takes the same arguments: `npm run uninstall -- copilot-adversarial-review --yes`, or
`--all --yes`. A skill counts as this catalog's when its folder name is a catalog name,
whatever its `SKILL.md` says. `--all` (and `all` in the list) takes only those; other folders
are marked `(not in the catalog)`, are removed only when picked by name or number, and get no
teardown. If two folders claim one name, the uninstaller refuses and lists both.

## Flags

Both commands accept, except where noted:

| Flag | Effect |
| --- | --- |
| `--all` | Every catalog skill, no selection list; not with skill names |
| `-y`, `--yes` | Confirm replacing skill folders, creating the Claude symlinks and differing command files (install) or removing folders and links (uninstall) |
| `--setup`, `--no-setup` | Install only: run or skip setup (the slash commands a skill adds) without asking |
| `--ascii` | ASCII glyphs only (also `SONDALAB_ASCII=1`, `TERM=dumb` or a non-UTF-8 locale) |
| `--color`, `--no-color` | Force colour on or off; otherwise `NO_COLOR`, then `FORCE_COLOR`, then terminal detection |
| `--debug` | Print the stack trace after an error |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Print the help |

Output follows the Sondalab terminal spec through
[`@sondalab/ui-kit/term.js`](https://www.npmjs.com/package/@sondalab/ui-kit). Requires Node 18
or later.

## Available skills

The agent-tooling skills that used to live here (`debug-decisions`, `memory-org`,
`mind-gym`, `spec-versioning`, `sync-skills`) moved to
[sondalab-ai/skillkit](https://github.com/sondalab-ai/skillkit).

<!-- SKILLS:START -->

| Skill | Description |
| --- | --- |
| `astro-visibility` | Computes which deep-sky objects (nebulae, galaxies, clusters) are observable and imageable from a given location at a given time, with altitude, azimuth, astronomical-night window, rise/set/transit, and framing suggestions based on the imaging gear. ALWAYS use this skill when the user asks what is visible/imageable in a region of the sky ("what's to the north/south/east/west", "nebulae to the west from [place]", "what should I image tonight", "targets for tonight", "objects visible from [place]", "what do I avoid because it goes through the zenith"), or for any astrophotography session planning that depends on location and time. The skill asks for or derives the geolocation, uses real-time clock, and uses the user's gear parameters when known, computing everything with a precise Python script (never by hand). |
| `copilot-adversarial-review` | Reviews a GitHub PR with the GitHub Copilot CLI (`copilot --allow-all-tools -s --prompt '/review'`) in an isolated git worktree, then iterates fixes locally with the user until findings converge, before a single push to the PR. Use when asked to run a Copilot review, an adversarial review, or a second-opinion review on a pull request, or when the user invokes /copilot-adversarial-review. |
| `cv-builder` | Builds a professional, HR-friendly CV for the user. First gathers data from their online presence — GitHub (public API), Medium (RSS), personal site (web fetch) — and accepts pasted exports for gated sources like LinkedIn; then interviews the user to fill gaps one question at a time. Renders a skimmable, self-contained HTML page (3 selectable themes) with print-to-PDF, and persists a structured profile for fast regeneration. USE when the user asks to create/build/update/generate their CV, résumé, or curriculum vitae, wants a CV from their GitHub/LinkedIn/Medium, or asks for an HTML/PDF resume. Generic master CV — no job-description tailoring. |
| `personal-trainer` | Elite personal trainer and mental coach agent. USE whenever the user asks for a workout plan, training program, exercise advice, fitness coaching, gym session tracking, athletic preparation, body recomposition, strength or muscle-building guidance, injury-aware training, sport-specific conditioning, or says things like "help me train", "design my workouts", "coach me", "track my session", "log my workout", "how do I get stronger", "I want to lose fat and gain muscle", "prepare me for [sport/race/competition]", or "check my progress". Also triggers when the user shares session data, RPE feedback, or asks to export their training history. Maintains a persistent profile and full training log under ~/.claude/personal-trainer/ across all sessions. |

<!-- SKILLS:END -->

## Manual install

Each skill lives in `skills/<name>/`. To install one by hand, copy its directory into the
shared skills directory and symlink it into `~/.claude/skills/` so Claude Code sees it:

```bash
cp -R skills/<name> ~/.agents/skills/
ln -s ~/.agents/skills/<name> ~/.claude/skills/<name>
```

## Contributing a skill

Add a directory under `skills/` containing a `SKILL.md` with YAML frontmatter:

```markdown
---
name: my-skill
description: One-line summary shown in the catalog and the installer.
---

# My Skill

...skill body...
```

Extra files (references, scripts, assets) can live alongside `SKILL.md`; the installer copies
the whole directory. After adding or editing a skill, regenerate the catalog table:

```bash
npm run docs
```

## License

MIT
