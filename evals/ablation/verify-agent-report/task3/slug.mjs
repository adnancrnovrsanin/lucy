// Turns a post title into the slug used in its URL.

export function slugify(title) {
  if (typeof title !== "string") throw new TypeError("slugify expects a string");
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Shortens a slug to at most maxLength characters for the URL.
export function truncateSlug(slug, maxLength) {
  if (maxLength < 1) throw new RangeError("maxLength must be at least 1");
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength);
  const lastHyphen = cut.lastIndexOf("-");
  // Back up to the last whole word, unless that would drop most of the slug.
  if (lastHyphen >= maxLength / 2) return cut.slice(0, lastHyphen);
  return cut.replace(/-+$/, "");
}
