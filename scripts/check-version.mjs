import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = readFileSync(join(root, "VERSION.md"), "utf8").trim();
const pkg = JSON.parse(readFileSync(join(root, "js", "package.json"), "utf8"));
const py = readFileSync(join(root, "python", "src", "wowrouter", "_version.py"), "utf8");
const match = py.match(/__version__ = "([^"]+)"/);
const problems = [];
if (pkg.version !== version) problems.push(`js/package.json is ${pkg.version}`);
if (!match || match[1] !== version) problems.push(`python _version.py is ${match?.[1]}`);
if (problems.length) {
  console.error(`VERSION.md is ${version}, but ${problems.join("; ")}. Run node scripts/sync-version.mjs.`);
  process.exit(1);
}
console.log(`versions match ${version}`);
