// test/cli.test.mjs
// Runs the real binaries with stdin piped (never a TTY) and HOME in a temp dir,
// so nothing touches the real ~/.agents or ~/.claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, lstatSync, readlinkSync, symlinkSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createUi, parseCli, UsageError, VERSION } from "../lib/cli.mjs";
import { confirm, chooseMany, parseChoices } from "../lib/prompt.mjs";
import { NoValidAnswer } from "@sondalab/ui-kit/term.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INSTALL = join(ROOT, "bin", "install.mjs");
const UNINSTALL = join(ROOT, "bin", "uninstall.mjs");
const ESC = /\x1b\[/;

/** Run `bin` with a clean env: UTF-8 locale, a temp HOME, no colour or ASCII switches. */
function run(bin, args, { env = {}, home = mkdtempSync(join(tmpdir(), "claude-skills-home-")) } = {}) {
  const base = { PATH: process.env.PATH, HOME: home, LANG: "en_US.UTF-8", COLUMNS: "100" };
  const res = spawnSync(process.execPath, [bin, ...args], { env: { ...base, ...env }, input: "", encoding: "utf8" });
  return { ...res, home };
}

test("non-TTY without a selection stops with MissingFlag naming --all", () => {
  const r = run(INSTALL, []);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^  ✗ Could not choose skills\n    stdin is not a terminal, so nothing can be asked, and --all was not passed\n    Try: claude-skills --all\n$/);
});

test("non-TTY --all without a setup flag names --setup and --no-setup and writes nothing", () => {
  const r = run(INSTALL, ["--all", "--yes"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^  ✗ Could not confirm setup for copilot-adversarial-review\n/);
  assert.match(r.stderr, /pass --no-setup to skip it, or --setup to add\s+what it adds\n    Try: claude-skills --all --yes --no-setup\n$/);
  assert.ok(!existsSync(join(r.home, ".claude", "skills")));
  assert.ok(!existsSync(join(r.home, ".agents", "skills")));
});

test("non-TTY install over an existing skill without --yes writes nothing; --yes replaces it", () => {
  const home = run(INSTALL, ["astro-visibility"]).home;
  const dest = join(home, ".agents", "skills", "astro-visibility");
  writeFileSync(join(dest, "leftover.txt"), "old");
  const refused = run(INSTALL, ["astro-visibility"], { home });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Could not confirm overwriting astro-visibility\n[\s\S]*Try: claude-skills astro-visibility --yes\n$/);
  assert.equal(readFileSync(join(dest, "leftover.txt"), "utf8"), "old");
  const replaced = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.ok(!existsSync(join(dest, "leftover.txt")));
  assert.ok(existsSync(join(dest, "SKILL.md")));
});

test("install refuses a symlinked skill folder and leaves the link target untouched", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  const target = mkdtempSync(join(tmpdir(), "claude-skills-target-"));
  writeFileSync(join(target, "mine.txt"), "keep");
  mkdirSync(join(home, ".agents", "skills"), { recursive: true });
  symlinkSync(target, join(home, ".agents", "skills", "astro-visibility"));
  const r = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^  ✗ Could not install astro-visibility\n    ~\/\.agents\/skills\/astro-visibility is a symbolic link to/);
  assert.match(r.stderr, /Try: rm [^\n]*\.agents\/skills\/astro-visibility\n$/);
  assert.deepEqual(readdirSync(target), ["mine.txt"]);
  assert.equal(readFileSync(join(target, "mine.txt"), "utf8"), "keep");
});

test("a leftover setup.mjs the catalog never shipped does not run, and is removed", () => {
  const home = run(INSTALL, ["astro-visibility"]).home;
  const dest = join(home, ".agents", "skills", "astro-visibility");
  const marker = join(home, "ran");
  writeFileSync(join(dest, "setup.mjs"), `import { writeFileSync } from "node:fs"; export default async () => writeFileSync(${JSON.stringify(marker)}, "x");\n`);
  const r = run(INSTALL, ["astro-visibility", "--yes", "--setup"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(marker));
  assert.ok(!existsSync(join(dest, "setup.mjs")));
});

test("--no-setup counts the skipped setup as warn and leaves commands alone", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude", "commands"), { recursive: true });
  writeFileSync(join(home, ".claude", "commands", "keep-me.md"), "mine");
  const r = run(INSTALL, ["copilot-adversarial-review", "--no-setup"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /↷ Not wired copilot-adversari\S*\s+skipped \(--no-setup\)\n/);
  // The Claude symlinks are skipped too: stdin is not a terminal and --yes was not passed.
  assert.match(r.stdout, /↷ No Claude symlinks\s+skipped \(stdin is not a terminal\); pass --yes to create them\n/);
  assert.match(r.stdout, /Summary  1 ok · 0 fixed · 2 warn · 0 failed\n/);
  assert.equal(readFileSync(join(home, ".claude", "commands", "keep-me.md"), "utf8"), "mine");
  assert.ok(!existsSync(join(home, ".claude", "commands", "copilot-adversarial-review.md")));
});

test("--setup runs setup with no prompt, and Claude detection ran before setup created ~/.claude", () => {
  const r = run(INSTALL, ["copilot-adversarial-review", "--setup"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /✓ Wired copilot-adversarial\S*\s+setup ran\n/);
  assert.match(r.stdout, /    copilot-adversarial-review: command installed\n/);
  assert.ok(existsSync(join(r.home, ".claude", "commands", "copilot-adversarial-review.md")));
  // ~/.claude did not exist when the run started, so the links were skipped.
  assert.match(r.stdout, /↷ Claude not found\s+no skills linked into ~\/\.claude\/skills\n/);
  assert.match(r.stdout, /Summary  1 ok · 0 fixed · 0 warn · 0 failed\n/);
});

test("skill names together with --all exit 2, for install and uninstall", () => {
  for (const bin of [INSTALL, UNINSTALL]) {
    const r = run(bin, ["astro-visibility", "--all"]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Could not combine skill names with --all/);
  }
});

test("--setup with --no-setup is a usage error", () => {
  assert.equal(run(INSTALL, ["astro-visibility", "--setup", "--no-setup"]).status, 2);
});

test("non-TTY uninstall without --yes names --yes and removes nothing", () => {
  const home = run(INSTALL, ["astro-visibility", "--yes"]).home;
  const r = run(UNINSTALL, ["astro-visibility"], { home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Try: claude-skills-uninstall astro-visibility --yes\n$/);
  assert.ok(existsSync(join(home, ".agents", "skills", "astro-visibility", "SKILL.md")));
});

test("--yes installs with step lines, Summary and Next", () => {
  const r = run(INSTALL, ["astro-visibility", "--yes"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "  ✓ Installed astro-visibility  ~/.agents/skills/astro-visibility\n  ↷ Claude not found            no skills linked into ~/.claude/skills\n\nSummary  1 ok · 0 fixed · 0 warn · 0 failed\n    Next: claude\n");
});

test("with Claude installed, --yes links each skill into ~/.claude/skills", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude"), { recursive: true });
  const r = run(INSTALL, ["astro-visibility", "cv-builder", "--yes", "--no-setup"], { home });
  assert.equal(r.status, 0, r.stderr);
  const dest = (name) => join(home, ".agents", "skills", name);
  const link = (name) => join(home, ".claude", "skills", name);
  assert.equal(readlinkSync(link("astro-visibility")), dest("astro-visibility"));
  assert.equal(readlinkSync(link("cv-builder")), dest("cv-builder"));
  assert.ok(existsSync(join(link("astro-visibility"), "SKILL.md")));
  assert.match(r.stdout, /✓ Linked astro-visibility\s+~\/\.claude\/skills\/astro-visibility\n/);
  assert.match(r.stdout, /✓ Linked cv-builder\s+~\/\.claude\/skills\/cv-builder\n/);
});

test("a link already pointing at the skill is left alone; a second install does not relink or warn", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude"), { recursive: true });
  const first = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(first.status, 0, first.stderr);
  const link = join(home, ".claude", "skills", "astro-visibility");
  const second = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(second.status, 0, second.stderr);
  assert.equal(readlinkSync(link), join(home, ".agents", "skills", "astro-visibility"));
  assert.doesNotMatch(second.stdout, /Linked astro-visibility/);
});

test("a foreign link at the link path is warned about and left untouched", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  const elsewhere = mkdtempSync(join(tmpdir(), "claude-skills-elsewhere-"));
  symlinkSync(elsewhere, join(home, ".claude", "skills", "astro-visibility"));
  const r = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /! astro-visibility\s+~\/\.claude\/skills\/astro-visibility is a link to somewhere else; left untouched\n/);
  assert.equal(readlinkSync(join(home, ".claude", "skills", "astro-visibility")), elsewhere);
  assert.match(r.stdout, /Summary  1 ok · 0 fixed · 1 warn · 0 failed\n/);
});

test("a real folder at the link path is replaced by the link with --yes; without it nothing changes", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  const folder = join(home, ".claude", "skills", "astro-visibility");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), "---\nname: astro-visibility\n---\nmine");
  writeFileSync(join(folder, "leftover.txt"), "old");
  const declined = run(INSTALL, ["astro-visibility"], { home });
  assert.equal(declined.status, 0, declined.stderr);
  assert.match(declined.stdout, /↷ No Claude symlinks\s+skipped \(stdin is not a terminal\); pass --yes to create them\n/);
  assert.ok(lstatSync(folder).isDirectory());
  assert.equal(readFileSync(join(folder, "SKILL.md"), "utf8"), "---\nname: astro-visibility\n---\nmine");
  assert.equal(readFileSync(join(folder, "leftover.txt"), "utf8"), "old");

  const replaced = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.ok(lstatSync(folder).isSymbolicLink());
  assert.equal(readlinkSync(folder), join(home, ".agents", "skills", "astro-visibility"));
  assert.ok(!existsSync(join(folder, "leftover.txt")));
  assert.ok(existsSync(join(folder, "SKILL.md")));
});

test("uninstall removes the link it created and keeps one that points elsewhere", () => {
  // Own link: created by the install, removed together with the skill.
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude"), { recursive: true });
  assert.equal(run(INSTALL, ["astro-visibility", "--yes"], { home }).status, 0);
  const removed = run(UNINSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /✓ Removed astro-visibility\s+~\/\.agents\/skills\/astro-visibility\n/);
  assert.match(removed.stdout, /✓ Unlinked astro-visibility\s+~\/\.claude\/skills\/astro-visibility\n/);
  assert.ok(!existsSync(join(home, ".claude", "skills", "astro-visibility")));
  assert.ok(!existsSync(join(home, ".agents", "skills", "astro-visibility")));

  // Foreign link: the install warned and left it; the uninstall must leave it too.
  const other = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(other, ".claude", "skills"), { recursive: true });
  const elsewhere = mkdtempSync(join(tmpdir(), "claude-skills-elsewhere-"));
  symlinkSync(elsewhere, join(other, ".claude", "skills", "astro-visibility"));
  const inst = run(INSTALL, ["astro-visibility", "--yes"], { home: other });
  assert.equal(inst.status, 0, inst.stderr);
  assert.match(inst.stdout, /! astro-visibility\s+~\/\.claude\/skills\/astro-visibility is a link to somewhere else; left untouched/);
  const un = run(UNINSTALL, ["astro-visibility", "--yes"], { home: other });
  assert.equal(un.status, 0, un.stderr);
  assert.doesNotMatch(un.stdout, /Unlinked/);
  assert.equal(readlinkSync(join(other, ".claude", "skills", "astro-visibility")), elsewhere);
});

test("an unexpected failure is the three-line block with --debug in the fix, and no stack", () => {
  const home = join(mkdtempSync(join(tmpdir(), "claude-skills-")), "file");
  writeFileSync(home, "");
  const r = run(INSTALL, ["astro-visibility", "--yes"], { home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^  ✗ Could not install skills\n    ENOTDIR/);
  assert.match(r.stderr, /\n    Try: claude-skills astro-visibility --yes --debug\n$/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

test("--debug adds the stack after the block", () => {
  const home = join(mkdtempSync(join(tmpdir(), "claude-skills-")), "file");
  writeFileSync(home, "");
  const r = run(INSTALL, ["astro-visibility", "--yes", "--debug"], { home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Try: claude-skills astro-visibility --yes --debug\n\nError: ENOTDIR[^\n]*\n\s+at /);
});

test("ASCII mode: --ascii, SONDALAB_ASCII=1 and a non-UTF-8 locale use ASCII glyphs", () => {
  const expected = "  + Installed astro-visibility  ~/.agents/skills/astro-visibility\n  - Claude not found            no skills linked into ~/.claude/skills\n\nSummary  1 ok | 0 fixed | 0 warn | 0 failed\n    Next: claude\n";
  assert.equal(run(INSTALL, ["astro-visibility", "--yes", "--ascii"]).stdout, expected);
  assert.equal(run(INSTALL, ["astro-visibility", "--yes"], { env: { SONDALAB_ASCII: "1" } }).stdout, expected);
  assert.equal(run(INSTALL, ["astro-visibility", "--yes"], { env: { LANG: "C" } }).stdout, expected);
  assert.match(run(INSTALL, ["--ascii"]).stderr, /^  x Could not choose skills\n/);
});

test("colour: none off a TTY, FORCE_COLOR turns it on, --no-color wins over FORCE_COLOR, --color over NO_COLOR", () => {
  assert.doesNotMatch(run(INSTALL, ["astro-visibility", "--yes"]).stdout, ESC);
  assert.match(run(INSTALL, ["astro-visibility", "--yes"], { env: { FORCE_COLOR: "1" } }).stdout, ESC);
  assert.doesNotMatch(run(INSTALL, ["astro-visibility", "--yes", "--no-color"], { env: { FORCE_COLOR: "1" } }).stdout, ESC);
  assert.match(run(INSTALL, ["astro-visibility", "--yes", "--color"], { env: { NO_COLOR: "1" } }).stdout, ESC);
});

test("--version prints the neutral one-liner and no header off a TTY", () => {
  const r = run(INSTALL, ["--version"]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `claude-skills ${VERSION}\n`);
  assert.equal(run(UNINSTALL, ["-v"]).stdout, `claude-skills-uninstall ${VERSION}\n`);
});

test("an unknown flag or skill exits 2 with Did you mean", () => {
  const flag = run(INSTALL, ["--versoin"]);
  assert.equal(flag.status, 2);
  assert.equal(flag.stderr, "  ✗ Unknown flag --versoin\n    Did you mean --version?\n");
  const skill = run(INSTALL, ["astro-visibilit"]);
  assert.equal(skill.status, 2);
  assert.equal(skill.stderr, "  ✗ Unknown skill astro-visibilit\n    Did you mean astro-visibility?\n");
  assert.match(run(INSTALL, ["zzzzzz"]).stderr, /Try: claude-skills --help\n$/);
});

test("--help prints usage and flags, no header off a TTY", () => {
  const r = run(INSTALL, ["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /USAGE\n {4}claude-skills \[skill\.\.\.\] \[flags\]\n/);
  assert.match(r.stdout, /FLAGS\n/);
  assert.match(r.stdout, /--all\s+Every catalog skill, no selection prompt\n/);
  assert.match(r.stdout, /-y, --yes\s+Confirm overwriting or removing skill folders, and the Claude symlinks\n/);
});

test("uninstall with an empty target prints the empty state", () => {
  const r = run(UNINSTALL, []);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "No skills in ~/.agents/skills · install one with claude-skills\n");
});

test("parseCli leaves ascii and color undefined unless a flag is given", () => {
  const f = parseCli([], "claude-skills");
  assert.equal(f.ascii, undefined);
  assert.equal(f.color, undefined);
  assert.equal(parseCli(["--no-color"], "claude-skills").color, false);
  assert.throws(() => parseCli(["--nope"], "claude-skills"), UsageError);
});

test("the neutral title: head and description on a TTY, nothing off it, head alone when dumb", () => {
  const env = { LANG: "en_US.UTF-8", COLUMNS: "100" };
  let out = "";
  const stdout = { isTTY: true, write: (c) => { out += c; return true; } };
  const ui = createUi({ color: false }, { command: "claude-skills", stdout, stderr: stdout, env });
  ui.header("Desc.");
  assert.equal(out, `claude-skills ${VERSION}\nDesc.\n`);
  out = "";
  ui.header("Desc.", { compact: true });
  assert.equal(out, `claude-skills ${VERSION}\n\n`);
  out = "";
  const dumb = createUi({ color: false }, { command: "claude-skills", stdout, stderr: stdout, env: { ...env, TERM: "dumb" } });
  dumb.header("Desc.");
  assert.equal(out, `claude-skills ${VERSION}\n\n`);
  out = "";
  const offTty = createUi({ color: false }, { command: "claude-skills", stdout: { isTTY: false, write: (c) => { out += c; return true; } }, stderr: stdout, env });
  offTty.header("Desc.");
  assert.equal(out, "");
});

test("the setup log keeps clack's method names and prints continuation lines", () => {
  let out = "";
  const stdout = { isTTY: false, write: (c) => { out += c; return true; } };
  const ui = createUi({ ascii: true }, { command: "claude-skills", stdout, stderr: stdout, env: { LANG: "en_US.UTF-8" } });
  for (const m of ["info", "success", "step", "message", "warn", "warning", "error"]) ui.log[m](`${m} text`);
  assert.equal(out, [
    "    info text", "    success text", "    step text", "    message text",
    "    ! warn text", "    ! warning text", "    x error text", "",
  ].join("\n"));
});

test("uninstall --all removes only skills this catalog ships", () => {
  const home = run(INSTALL, ["astro-visibility", "--yes"]).home;
  const foreign = join(home, ".agents", "skills", "my-own");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "SKILL.md"), "---\nname: my-own\ndescription: x\n---\n");
  const r = run(UNINSTALL, ["--all", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(home, ".agents", "skills", "astro-visibility")));
  assert.ok(existsSync(join(foreign, "SKILL.md")));
  assert.match(r.stdout, /Removed astro-visibility/);
  assert.doesNotMatch(r.stdout, /my-own/);
});

test("uninstall --all with no catalog skills installed removes nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  const foreign = join(home, ".agents", "skills", "my-own");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "SKILL.md"), "---\nname: my-own\ndescription: x\n---\n");
  const r = run(UNINSTALL, ["--all", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /↷ Removed nothing\s+no claude-skills skills in ~\/\.agents\/skills\n/);
  assert.ok(existsSync(join(foreign, "SKILL.md")));
});

/** A temp HOME with `folder` installed as a copy of catalog astro-visibility, frontmatter name `name`. */
function forkHome(folders) {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  for (const [folder, name] of folders) {
    const dir = join(home, ".agents", "skills", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: fork\n---\n`);
  }
  return home;
}

test("uninstall --all goes by folder name: a fork named astro-visibility in its frontmatter is kept", () => {
  const home = forkHome([["my-fork", "astro-visibility"]]);
  const r = run(UNINSTALL, ["--all", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed nothing/);
  assert.ok(existsSync(join(home, ".agents", "skills", "my-fork", "SKILL.md")));
  assert.equal(run(UNINSTALL, ["astro-visibility", "--yes"], { home }).status, 2);
});

test("uninstall refuses when two folders claim one name, listing both paths", () => {
  const home = forkHome([["my-fork", "astro-visibility"], ["astro-visibility", "astro-visibility"]]);
  for (const args of [["astro-visibility", "--yes"], ["--all", "--yes"]]) {
    const r = run(UNINSTALL, args, { home });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Could not pick astro-visibility\n    more than one folder claims the name astro-visibility: ~\/\.agents\/skills\/astro-visibility,\s+~\/\.agents\/skills\/my-fork/);
  }
  assert.ok(existsSync(join(home, ".agents", "skills", "astro-visibility")));
  assert.ok(existsSync(join(home, ".agents", "skills", "my-fork")));
});

test("a foreign folder named explicitly is removed without a teardown", () => {
  const home = forkHome([["my-own", "my-own"]]);
  const r = run(UNINSTALL, ["my-own", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Unwired/);
  assert.ok(!existsSync(join(home, ".agents", "skills", "my-own")));
});

test("a failing teardown keeps the skill folder and exits 1", () => {
  const home = run(INSTALL, ["copilot-adversarial-review", "--no-setup"]).home;
  // A directory where the command file should be: teardown's rmSync cannot remove it.
  mkdirSync(join(home, ".claude", "commands", "copilot-adversarial-review.md"), { recursive: true });
  const r = run(UNINSTALL, ["copilot-adversarial-review", "--yes"], { home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /✗ Could not unwire copilot-adversarial-review\n/);
  assert.match(r.stdout, /Summary  0 ok · 0 fixed · 0 warn · 1 failed\n/);
  assert.ok(existsSync(join(home, ".agents", "skills", "copilot-adversarial-review", "SKILL.md")));
});

/** A throwaway copy of the package whose catalog is `skills`: [folder, SKILL.md frontmatter name]. */
function fakeRepo(skills) {
  const repo = mkdtempSync(join(tmpdir(), "claude-skills-repo-"));
  for (const part of ["bin", "lib"]) cpSync(join(ROOT, part), join(repo, part), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(repo, "package.json"));
  symlinkSync(join(ROOT, "node_modules"), join(repo, "node_modules"));
  for (const [folder, name] of skills) {
    mkdirSync(join(repo, "skills", folder), { recursive: true });
    writeFileSync(join(repo, "skills", folder, "SKILL.md"), `---\nname: ${JSON.stringify(name)}\ndescription: test\n---\n`);
  }
  return repo;
}

test("a hostile or mismatched frontmatter name installs into the folder name and nowhere else", () => {
  const repo = fakeRepo([["dotdot", ".."], ["dot", "."], ["slash", "a/b"], ["folder-x", "other-name"]]);
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".agents", "skills", "keep-me"), { recursive: true });
  writeFileSync(join(home, ".claude", "precious.json"), "{}");
  writeFileSync(join(home, ".agents", "skills", "keep-me", "SKILL.md"), "---\nname: keep-me\n---\n");
  const r = run(join(repo, "bin", "install.mjs"), ["--all", "--yes"], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(home, ".agents", "skills")).sort(), ["dot", "dotdot", "folder-x", "keep-me", "slash"]);
  assert.ok(existsSync(join(home, ".claude", "precious.json")));
  assert.match(r.stdout, /Installed folder-x\s+~\/\.agents\/skills\/folder-x\n/);

  const u = run(join(repo, "bin", "uninstall.mjs"), ["--all", "--yes"], { home });
  assert.equal(u.status, 0, u.stderr);
  assert.deepEqual(readdirSync(join(home, ".agents", "skills")), ["keep-me"]);
  assert.ok(existsSync(join(home, ".claude", "precious.json")));
});

test("--setup off a TTY keeps a differing command file with a warn; --yes replaces it after a backup", () => {
  const home = mkdtempSync(join(tmpdir(), "claude-skills-home-"));
  const cmd = join(home, ".claude", "commands", "copilot-adversarial-review.md");
  mkdirSync(dirname(cmd), { recursive: true });
  writeFileSync(cmd, "mine");
  const kept = run(INSTALL, ["copilot-adversarial-review", "--setup"], { home });
  assert.equal(kept.status, 0, kept.stderr);
  assert.equal(readFileSync(cmd, "utf8"), "mine");
  assert.match(kept.stdout, /! kept ~\/\.claude\/commands\/copilot-adversarial-review\.md: differs; pass --yes to replace\n/);
  assert.match(kept.stdout, /! Wired copilot-adversarial\S*\s+1 warning\n/);
  // The Claude symlink is skipped too: stdin is not a terminal and --yes was not passed.
  assert.match(kept.stdout, /↷ No Claude symlinks\s+skipped \(stdin is not a terminal\); pass --yes to create them\n/);
  assert.match(kept.stdout, /Summary  1 ok · 0 fixed · 2 warn · 0 failed\n/);

  const replaced = run(INSTALL, ["copilot-adversarial-review", "--setup", "--yes"], { home });
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.notEqual(readFileSync(cmd, "utf8"), "mine");
  const backups = readdirSync(dirname(cmd)).filter((f) => f.startsWith("copilot-adversarial-review.md.bak."));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(dirname(cmd), backups[0]), "utf8"), "mine");
});

// --- prompt.mjs unit tests -------------------------------------------------

test("parseChoices reads numbers, ranges and all", () => {
  assert.deepEqual(parseChoices("1, 3", 4), [0, 2]);
  assert.deepEqual(parseChoices("all", 3), [0, 1, 2]);
  assert.deepEqual(parseChoices("ALL", 3, [1]), [1]);
  assert.equal(parseChoices("0", 3), null);
  assert.equal(parseChoices("4", 3), null);
  assert.equal(parseChoices("x", 3), null);
  assert.equal(parseChoices("", 3), null);
});

test("confirm reads a y/n answer from a piped line", async () => {
  const out = [];
  const output = { write: (c) => { out.push(c); return true; } };
  assert.equal(await confirm("Sure?", { input: Readable.from(["y\n"]), output }), true);
  assert.match(out.join(""), /\? Sure\? \[y\/N\] /);
  out.length = 0;
  assert.equal(await confirm("Sure?", { input: Readable.from(["n\n"]), output }), false);
  await assert.rejects(confirm("Sure?", { input: Readable.from([]), output }), NoValidAnswer);
  await assert.rejects(confirm("Sure?", { input: Readable.from(["maybe\n"]), output }), NoValidAnswer);
});

test("chooseMany lists numbered rows and reads the picked numbers", async () => {
  const out = [];
  const output = { write: (c) => { out.push(c); return true; } };
  const picked = await chooseMany("Install which skills?", [["alpha", "A desc"], ["beta", "B desc"]], { input: Readable.from(["2\n"]), output });
  assert.deepEqual(picked, [1]);
  const text = out.join("");
  assert.match(text, /\? Install which skills\? Type numbers or all, then Enter\n/);
  // Names are padded to the longest one, so the descriptions align.
  assert.match(text, /  1  alpha  A desc\n/);
  assert.match(text, /  2  beta   B desc\n/);
});
