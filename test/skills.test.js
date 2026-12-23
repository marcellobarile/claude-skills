import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, symlinkSync, readlinkSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverSkills, copySkill, linkState, createLink, removeLinkTo, linkIntoClaude } from "../lib/skills.mjs";
import { renderTable, injectTable } from "../scripts/gen-readme.mjs";

function tmpRoot() {
  return mkdtempSync(join(tmpdir(), "claude-skills-test-"));
}

function writeSkill(root, name, frontmatter, body = "body") {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `${frontmatter}\n\n${body}`);
  return dir;
}

test("discoverSkills returns metadata for valid skills, sorted by name", () => {
  const root = tmpRoot();
  writeSkill(root, "beta", "---\nname: beta\ndescription: B desc\n---");
  writeSkill(root, "alpha", "---\nname: alpha\ndescription: A desc\n---");

  const skills = discoverSkills(root);
  assert.equal(skills.length, 2);
  assert.deepEqual(skills.map((s) => s.name), ["alpha", "beta"]);
  assert.equal(skills[0].description, "A desc");
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills falls back to dir name when frontmatter name is missing", () => {
  const root = tmpRoot();
  writeSkill(root, "no-name", "---\ndescription: only desc\n---");
  const skills = discoverSkills(root);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "no-name");
  assert.equal(skills[0].description, "only desc");
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills skips malformed frontmatter without throwing", () => {
  const root = tmpRoot();
  writeSkill(root, "good", "---\nname: good\ndescription: ok\n---");
  writeSkill(root, "bad", "---\nname: [unterminated\n---");
  const skills = discoverSkills(root);
  assert.deepEqual(skills.map((s) => s.name), ["good"]);
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills returns [] for missing or empty dir", () => {
  assert.deepEqual(discoverSkills(join(tmpdir(), "does-not-exist-xyz")), []);
  const empty = tmpRoot();
  assert.deepEqual(discoverSkills(empty), []);
  rmSync(empty, { recursive: true, force: true });
});

test("copySkill copies nested files recursively and overwrites", () => {
  const root = tmpRoot();
  const src = join(root, "src");
  mkdirSync(join(src, "references"), { recursive: true });
  writeFileSync(join(src, "SKILL.md"), "main");
  writeFileSync(join(src, "references", "extra.md"), "extra");

  const dest = join(root, "dest", "my-skill");
  copySkill(src, dest);
  assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "main");
  assert.equal(readFileSync(join(dest, "references", "extra.md"), "utf8"), "extra");

  writeFileSync(join(src, "SKILL.md"), "updated");
  copySkill(src, dest);
  assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "updated");
  assert.ok(existsSync(join(dest, "references", "extra.md")));
  rmSync(root, { recursive: true, force: true });
});

test("linkState classifies missing, linked, folder, foreign and file", () => {
  const root = tmpRoot();
  const dest = join(root, "real");
  mkdirSync(dest, { recursive: true });

  const link = join(root, "link");
  assert.equal(linkState(link, dest), "missing");

  symlinkSync(dest, link);
  assert.equal(linkState(link, dest), "linked");

  rmSync(link);
  symlinkSync(join(root, "elsewhere"), link);
  assert.equal(linkState(link, dest), "foreign");

  rmSync(link);
  symlinkSync(join(root, "nowhere"), link); // broken link
  assert.equal(linkState(link, dest), "foreign");

  rmSync(link);
  mkdirSync(link);
  writeFileSync(join(link, "stale.md"), "old layout");
  assert.equal(linkState(link, dest), "folder");

  rmSync(link, { recursive: true, force: true });
  writeFileSync(link, "a file");
  assert.equal(linkState(link, dest), "foreign");
  rmSync(root, { recursive: true, force: true });
});

test("createLink creates parent directories and the symlink", () => {
  const root = tmpRoot();
  const dest = join(root, "real");
  mkdirSync(dest, { recursive: true });
  const link = join(root, "nested", "deeper", "link");

  createLink(link, dest);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), dest);
  rmSync(root, { recursive: true, force: true });
});

test("removeLinkTo removes only a link whose target matches", () => {
  const root = tmpRoot();
  const dest = join(root, "real");
  const other = join(root, "elsewhere");
  mkdirSync(dest, { recursive: true });
  mkdirSync(other, { recursive: true });

  const own = join(root, "own");
  symlinkSync(dest, own);
  assert.equal(removeLinkTo(own, dest), true);
  assert.ok(!existsSync(own));

  const foreign = join(root, "foreign");
  symlinkSync(other, foreign);
  assert.equal(removeLinkTo(foreign, dest), false);
  assert.ok(lstatSync(foreign).isSymbolicLink()); // still there, untouched
  rmSync(foreign);

  const folder = join(root, "folder");
  mkdirSync(folder);
  assert.equal(removeLinkTo(folder, dest), false);
  assert.ok(existsSync(folder));

  assert.equal(removeLinkTo(join(root, "absent"), dest), false);
  rmSync(root, { recursive: true, force: true });
});

function logStub() {
  const entries = { warn: [], success: [], error: [], info: [] };
  return {
    entries,
    warn: (m) => entries.warn.push(m),
    success: (m) => entries.success.push(m),
    error: (m) => entries.error.push(m),
    info: (m) => entries.info.push(m),
  };
}

test("linkIntoClaude creates links after confirmation", async () => {
  const root = tmpRoot();
  const targetDir = join(root, "agents", "skills");
  const claudeDir = join(root, "claude");
  mkdirSync(join(targetDir, "alpha"), { recursive: true });
  mkdirSync(join(targetDir, "beta"), { recursive: true });
  const asked = [];
  const log = logStub();

  await linkIntoClaude(["alpha", "beta"], {
    targetDir,
    claudeDir,
    ask: async (m) => { asked.push(m); return true; },
    log,
  });

  assert.equal(asked.length, 1);
  assert.match(asked[0], /alpha, beta/);
  for (const name of ["alpha", "beta"]) {
    const link = join(claudeDir, "skills", name);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.equal(readlinkSync(link), join(targetDir, name));
  }
  rmSync(root, { recursive: true, force: true });
});

test("linkIntoClaude creates nothing when confirmation is refused", async () => {
  const root = tmpRoot();
  const targetDir = join(root, "agents", "skills");
  const claudeDir = join(root, "claude");
  mkdirSync(join(targetDir, "alpha"), { recursive: true });
  const log = logStub();

  await linkIntoClaude(["alpha"], {
    targetDir,
    claudeDir,
    ask: async () => false,
    log,
  });

  assert.ok(!existsSync(join(claudeDir, "skills", "alpha")));
  assert.equal(log.entries.warn.length, 1);
  rmSync(root, { recursive: true, force: true });
});

test("linkIntoClaude replaces a real folder at the link path after confirmation", async () => {
  const root = tmpRoot();
  const targetDir = join(root, "agents", "skills");
  const claudeDir = join(root, "claude");
  mkdirSync(join(targetDir, "alpha"), { recursive: true });
  const link = join(claudeDir, "skills", "alpha");
  mkdirSync(link, { recursive: true });
  writeFileSync(join(link, "stale.md"), "old layout");
  const asked = [];
  const log = logStub();

  await linkIntoClaude(["alpha"], {
    targetDir,
    claudeDir,
    ask: async (m) => { asked.push(m); return true; },
    log,
  });

  assert.equal(asked.length, 1);
  assert.match(asked[0], /cartella sul percorso/);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), join(targetDir, "alpha"));
  rmSync(root, { recursive: true, force: true });
});

test("linkIntoClaude leaves a correct link and a foreign link untouched", async () => {
  const root = tmpRoot();
  const targetDir = join(root, "agents", "skills");
  const claudeDir = join(root, "claude");
  mkdirSync(join(targetDir, "alpha"), { recursive: true });
  mkdirSync(join(targetDir, "beta"), { recursive: true });
  mkdirSync(join(claudeDir, "skills"), { recursive: true });
  symlinkSync(join(targetDir, "alpha"), join(claudeDir, "skills", "alpha")); // already correct
  symlinkSync(join(root, "elsewhere"), join(claudeDir, "skills", "beta")); // foreign
  let asked = 0;
  const log = logStub();

  await linkIntoClaude(["alpha", "beta"], {
    targetDir,
    claudeDir,
    ask: async () => { asked++; return true; },
    log,
  });

  assert.equal(asked, 0); // nothing replaceable: no confirmation asked
  assert.equal(readlinkSync(join(claudeDir, "skills", "alpha")), join(targetDir, "alpha"));
  assert.equal(readlinkSync(join(claudeDir, "skills", "beta")), join(root, "elsewhere"));
  assert.equal(log.entries.warn.length, 1); // the foreign link is reported
  assert.match(log.entries.warn[0], /beta/);
  rmSync(root, { recursive: true, force: true });
});

test("linkIntoClaude does nothing when every link is already correct", async () => {
  const root = tmpRoot();
  const targetDir = join(root, "agents", "skills");
  const claudeDir = join(root, "claude");
  mkdirSync(join(targetDir, "alpha"), { recursive: true });
  mkdirSync(join(claudeDir, "skills"), { recursive: true });
  symlinkSync(join(targetDir, "alpha"), join(claudeDir, "skills", "alpha"));
  let asked = 0;

  await linkIntoClaude(["alpha"], {
    targetDir,
    claudeDir,
    ask: async () => { asked++; return true; },
    log: logStub(),
  });

  assert.equal(asked, 0);
  rmSync(root, { recursive: true, force: true });
});

test("renderTable renders rows and escapes pipes", () => {
  const table = renderTable([{ name: "x", description: "a | b" }]);
  assert.match(table, /\| `x` \| a \\\| b \|/);
});

test("renderTable shows placeholder for empty catalog", () => {
  assert.match(renderTable([]), /Nessuna skill ancora/);
});

test("injectTable replaces only between markers, keeping surrounding text", () => {
  const readme = "Top\n<!-- SKILLS:START -->\nOLD\n<!-- SKILLS:END -->\nBottom";
  const out = injectTable(readme, "NEW");
  assert.match(out, /^Top/);
  assert.match(out, /Bottom$/);
  assert.match(out, /NEW/);
  assert.doesNotMatch(out, /OLD/);
});

test("injectTable throws when markers are missing", () => {
  assert.throws(() => injectTable("no markers here", "X"), /markers/);
});
