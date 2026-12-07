import { mkdir, realpath, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = join(homedir(), ".local", "bin");
const target = join(dir, "picupload");
const source = join(import.meta.dirname, "picupload.ts");
await mkdir(dir, { recursive: true });
try { await symlink(source, target); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST" || await realpath(target) !== source) throw error;
}
console.log(target);
