// Run by `npm exec --package=playwright@<pin> -- node npx-bin.cjs`: prints the
// node_modules/.bin entry npm exec put on PATH, which names the npx cache
// holding the pinned Playwright. A file, not `node -e`, so no shell on any
// platform has to carry the program text.
const path = require("path");
const suffix = path.join("node_modules", ".bin");
console.log((process.env.PATH || "").split(path.delimiter).find((entry) => entry.endsWith(suffix)) || "");
