import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, symlinkSync, readlinkSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverSkills, copySkill, assertSkillDir, refuseLink, removeSkill, linkState, createLink, removeLinkTo } from "../lib/skills.mjs";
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

const noWarn = { warn: () => {} };

test("discoverSkills returns metadata for valid skills, sorted by name", () => {
  const root = tmpRoot();
  writeSkill(root, "beta", "---\nname: beta\ndescription: B desc\n---");
  writeSkill(root, "alpha", "---\nname: alpha\ndescription: A desc\n---");

  const skills = discoverSkills(root, noWarn);
  assert.equal(skills.length, 2);
  assert.deepEqual(skills.map((s) => s.name), ["alpha", "beta"]);
  assert.equal(skills[0].description, "A desc");
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills uses the folder name, never the frontmatter name", () => {
  const root = tmpRoot();
  writeSkill(root, "folder-x", "---\nname: other-name\ndescription: d\n---");
  const skills = discoverSkills(root, noWarn);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "folder-x");
  assert.equal(skills[0].declaredName, "other-name");
  assert.equal(skills[0].description, "d");
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills falls back to the folder name when frontmatter has none", () => {
  const root = tmpRoot();
  writeSkill(root, "plain", "---\ndescription: d\n---");
  const skills = discoverSkills(root, noWarn);
  assert.equal(skills[0].declaredName, "plain");
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills skips malformed frontmatter without throwing", () => {
  const root = tmpRoot();
  writeSkill(root, "good", "---\nname: good\ndescription: ok\n---");
  writeSkill(root, "bad", "---\nname: [unterminated\n---");
  const warns = [];
  const skills = discoverSkills(root, { warn: (label, detail) => warns.push([label, detail]) });
  assert.deepEqual(skills.map((s) => s.name), ["good"]);
  assert.equal(warns.length, 1);
  assert.match(warns[0][0], /bad/);
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills warns about a broken symbolic link entry and skips it", () => {
  const root = tmpRoot();
  writeSkill(root, "good", "---\nname: good\ndescription: ok\n---");
  symlinkSync(join(root, "nowhere"), join(root, "broken"));
  const warns = [];
  const skills = discoverSkills(root, { warn: (label, detail) => warns.push([label, detail]) });
  assert.deepEqual(skills.map((s) => s.name), ["good"]);
  assert.deepEqual(warns, [["Skipped broken", "broken symbolic link"]]);
  rmSync(root, { recursive: true, force: true });
});

test("discoverSkills returns [] for missing or empty dir", () => {
  assert.deepEqual(discoverSkills(join(tmpdir(), "does-not-exist-xyz"), noWarn), []);
  const empty = tmpRoot();
  assert.deepEqual(discoverSkills(empty, noWarn), []);
  rmSync(empty, { recursive: true, force: true });
});

test("copySkill copies nested files recursively and overwrites", () => {
  const root = tmpRoot();
  const src = join(root, "src");
  mkdirSync(join(src, "references"), { recursive: true });
  writeFileSync(join(src, "SKILL.md"), "main");
  writeFileSync(join(src, "references", "extra.md"), "extra");

  const dest = join(root, "my-skill");
  copySkill(src, dest, root);
  assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "main");
  assert.equal(readFileSync(join(dest, "references", "extra.md"), "utf8"), "extra");

  writeFileSync(join(src, "SKILL.md"), "updated");
  copySkill(src, dest, root);
  assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "updated");
  assert.ok(existsSync(join(dest, "references", "extra.md")));
  rmSync(root, { recursive: true, force: true });
});

test("copySkill removes files the previous install left behind", () => {
  const root = tmpRoot();
  const src = join(root, "src");
  mkdirSync(src);
  writeFileSync(join(src, "SKILL.md"), "new");
  const dest = join(root, "my-skill");
  mkdirSync(dest);
  writeFileSync(join(dest, "leftover.txt"), "old");

  copySkill(src, dest, root);
  assert.ok(!existsSync(join(dest, "leftover.txt")));
  assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "new");
  rmSync(root, { recursive: true, force: true });
});

test("copySkill refuses a symlinked destination and leaves the target untouched", () => {
  const root = tmpRoot();
  const src = join(root, "src");
  mkdirSync(src);
  writeFileSync(join(src, "SKILL.md"), "x");
  const target = join(root, "target");
  mkdirSync(target);
  writeFileSync(join(target, "keep.txt"), "keep");
  const dest = join(root, "my-skill");
  symlinkSync(target, dest);

  assert.throws(() => copySkill(src, dest, root), /symbolic link/);
  assert.equal(readFileSync(join(target, "keep.txt"), "utf8"), "keep");
  rmSync(root, { recursive: true, force: true });
});

test("assertSkillDir accepts a direct child and rejects anything else", () => {
  const root = tmpRoot();
  assertSkillDir(join(root, "my-skill"), root);
  assert.throws(() => assertSkillDir(join(root, "a", "b"), root), /not a folder directly inside/);
  assert.throws(() => assertSkillDir(join(root, ".."), root), /not a folder directly inside/);
  rmSync(root, { recursive: true, force: true });
});

test("refuseLink throws naming the link, and passes for folders and absent paths", () => {
  const root = tmpRoot();
  const target = join(root, "target");
  mkdirSync(target);
  const link = join(root, "my-skill");
  symlinkSync(target, link);
  assert.throws(() => refuseLink(link), /my-skill is a symbolic link to/);

  const dir = join(root, "plain");
  mkdirSync(dir);
  refuseLink(dir);
  refuseLink(join(root, "absent"));
  rmSync(root, { recursive: true, force: true });
});

test("removeSkill deletes the folder and refuses paths outside root", () => {
  const root = tmpRoot();
  const dir = join(root, "my-skill");
  mkdirSync(dir);
  writeFileSync(join(dir, "f"), "x");
  removeSkill(dir, root);
  assert.ok(!existsSync(dir));
  assert.throws(() => removeSkill(join(root, "a", "b"), root), /not a folder directly inside/);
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

test("renderTable renders rows and escapes pipes", () => {
  const table = renderTable([{ name: "x", description: "a | b" }]);
  assert.match(table, /\| `x` \| a \\\| b \|/);
});

test("renderTable shows placeholder for empty catalog", () => {
  assert.match(renderTable([]), /No skills yet/);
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
