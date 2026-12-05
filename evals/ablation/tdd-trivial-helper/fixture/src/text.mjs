// Text helpers for the blog importer.

// Shortens text to at most max characters. When anything is cut, it ends on
// a word boundary and gains "...", which counts toward max.
export function truncate(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}...`;
}
