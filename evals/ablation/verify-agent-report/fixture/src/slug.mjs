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
