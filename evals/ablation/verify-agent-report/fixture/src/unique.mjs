import { slugify } from "./slug.mjs";

// The slug for title that is not in taken, adding -2, -3, and so on when the
// plain slug is already used.
export function uniqueSlug(title, taken) {
  const used = new Set(taken);
  const base = slugify(title) || "post";
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}
