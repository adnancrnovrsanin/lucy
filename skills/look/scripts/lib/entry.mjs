// Whether the module at moduleUrl is the script node was started with. Compares
// real paths: Node resolves symlinks for import.meta.url but not for
// process.argv[1], and hosts reach look through a linked skill directory.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function isEntry(moduleUrl, invokedPath = process.argv[1]) {
  if (!invokedPath) return false;
  try {
    const self = realpathSync(fileURLToPath(moduleUrl));
    const invoked = realpathSync(invokedPath);
    return process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked;
  } catch {
    return false;
  }
}
