import { readdirSync, statSync, lstatSync, readFileSync, mkdirSync, cpSync, symlinkSync, rmSync, readlinkSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Absolute path to the repo's skills/ directory. */
export const SKILLS_DIR = join(__dirname, "..", "skills");

/** Where skills are installed for real: the directory every agent tool reads. */
export const AGENTS_SKILLS_DIR = join(homedir(), ".agents", "skills");

/** Where Claude Code looks for skills; installed skills are symlinked in here. */
export const CLAUDE_SKILLS_DIR = join(homedir(), ".claude", "skills");

/**
 * Scan a skills directory and return metadata for each valid skill.
 * A valid skill is a subdirectory containing a SKILL.md with parseable
 * frontmatter. Malformed skills are skipped with a stderr warning, never thrown.
 * @returns {{name: string, description: string, dir: string}[]}
 */
export function discoverSkills(skillsDir = SKILLS_DIR) {
  if (!existsSync(skillsDir)) return [];

  const entries = readdirSync(skillsDir).filter((entry) => {
    const dir = join(skillsDir, entry);
    return statSync(dir).isDirectory() && existsSync(join(dir, "SKILL.md"));
  });

  const skills = [];
  for (const entry of entries) {
    const dir = join(skillsDir, entry);
    try {
      const { data } = matter(readFileSync(join(dir, "SKILL.md"), "utf8"));
      skills.push({
        name: data.name || entry,
        description: (data.description || "").trim(),
        dir,
      });
    } catch (err) {
      process.stderr.write(`warning: skipping "${entry}" — invalid SKILL.md (${err.message})\n`);
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Recursively copy a skill directory to a destination, replacing any existing
 * contents. Creates parent directories as needed.
 */
export function copySkill(srcDir, destDir) {
  mkdirSync(dirname(destDir), { recursive: true });
  cpSync(srcDir, destDir, { recursive: true });
}

/**
 * Classify the path `link` takes for a skill whose real folder is `dest`:
 * "missing" when nothing is there, "linked" when it is a symlink whose target
 * string is `dest` exactly, "folder" when a real folder holds the path — the
 * layout this tool replaces, so it may be removed after a confirmation — and
 * "foreign" for anything else (a symlink elsewhere, a broken link, a file),
 * which this tool never removes or replaces.
 */
export function linkState(link, dest) {
  let st;
  try {
    st = lstatSync(link);
  } catch {
    return "missing";
  }
  if (st.isSymbolicLink()) {
    try {
      return readlinkSync(link) === dest ? "linked" : "foreign";
    } catch {
      return "foreign";
    }
  }
  return st.isDirectory() ? "folder" : "foreign";
}

/** Symlink `link` to `dest`, creating `link`'s parent folder. Never replaces. */
export function createLink(link, dest) {
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(dest, link);
}

/**
 * Remove `link` only when it is a symlink whose target string is `dest` — the
 * link this tool created. A link elsewhere, or anything that is not a link,
 * is left alone. Returns true when a link was removed.
 */
export function removeLinkTo(link, dest) {
  try {
    if (lstatSync(link).isSymbolicLink() && readlinkSync(link) === dest) {
      rmSync(link, { force: true });
      return true;
    }
  } catch {
    // absent or not a link: nothing of ours to remove
  }
  return false;
}

/**
 * Symlink each installed skill folder (under `targetDir`) into
 * `claudeDir/skills`, so Claude Code sees it: it does not scan ~/.agents.
 * `names` are folder names. `ask(message)` resolves to a boolean (the caller
 * handles cancellation); `log` reports. A real folder at a link path is the
 * layout this tool replaces: it goes after one confirmation. A link pointing
 * elsewhere is reported and left untouched, never replaced. A link that is
 * already correct is left alone.
 */
export async function linkIntoClaude(names, { targetDir, claudeDir, ask, log }) {
  const linkOf = (name) => join(claudeDir, "skills", name);
  const destOf = (name) => join(targetDir, name);
  const states = new Map(names.map((name) => [name, linkState(linkOf(name), destOf(name))]));
  for (const name of names) {
    if (states.get(name) === "foreign") {
      log.warn(`${linkOf(name)} è un link verso un'altra destinazione: lasciato intatto`);
    }
  }
  const replaceable = names.filter((name) => states.get(name) === "folder" || states.get(name) === "missing");
  if (!replaceable.length) return;
  const folders = replaceable.filter((name) => states.get(name) === "folder");
  const skillsDir = join(claudeDir, "skills");
  const many = replaceable.length > 1;
  let message = `Creare ${many ? "i" : "il"} symlink per ${replaceable.join(", ")} in ${skillsDir} così Claude Code ${many ? "le vede" : "la vede"}?`;
  if (folders.length) {
    const foldersMany = folders.length > 1;
    message += ` ${folders.join(", ")} ${foldersMany ? "hanno" : "ha"} una cartella sul percorso: verrà ${foldersMany ? "sostituita dai symlink" : "sostituita dal symlink"}.`;
  }
  if (!(await ask(message))) {
    log.warn(`Nessun symlink creato in ${skillsDir}.`);
    return;
  }
  for (const name of replaceable) {
    const link = linkOf(name);
    if (states.get(name) === "folder") rmSync(link, { recursive: true, force: true });
    createLink(link, destOf(name));
    log.success(`Linkata: ${name}`);
  }
}
