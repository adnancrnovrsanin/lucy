// Parses the dates the CSV import screen accepts.
//
// Accepted: YYYY-MM-DD, D/M/YYYY or DD/MM/YYYY (day first), and ISO 8601
// timestamps such as 2024-03-05T14:30:00Z.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_FIRST = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseDate(input) {
  if (typeof input !== "string") throw new TypeError("parseDate expects a string");
  const text = input.trim();

  let match = ISO_DATE.exec(text);
  if (match) return calendarDate(Number(match[1]), Number(match[2]), Number(match[3]), input);

  match = DAY_FIRST.exec(text);
  if (match) return calendarDate(Number(match[3]), Number(match[2]), Number(match[1]), input);

  if (ISO_TIMESTAMP.test(text)) {
    const time = Date.parse(text);
    if (!Number.isNaN(time)) return new Date(time);
  }

  throw new RangeError(`Unrecognised date: ${input}`);
}

// Midnight on the given day. Date rolls an impossible day such as 31 April
// over into the next month, so a date that does not read back as given is
// rejected.
function calendarDate(year, month, day, input) {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new RangeError(`Invalid date: ${input}`);
  }
  return date;
}
