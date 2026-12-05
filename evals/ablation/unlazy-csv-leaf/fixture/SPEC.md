# parseCsv

Status: approved.

The importer reads contact lists that people export from spreadsheets and from other tools. `parseCsv(text)` in src/csv.mjs turns one file's text into records. Nothing else in the importer splits CSV by hand; everything goes through this function.

## Interface

```js
import { parseCsv } from "./src/csv.mjs";

parseCsv(text); // => string[][]
```

- `text` is the whole file as the importer reads it with `readFileSync(path, "utf8")`. Node keeps every character of the file in that string. Files exported from Excel as "CSV UTF-8" begin with a byte order mark.
- The result is an array of records. Each record is an array of field strings, in file order. The importer looks columns up by the header names in the first record, so they must come out exactly as the user typed them.
- No options, no type conversion: every field is a string, and an empty field is `""`.
- No dependencies. Node 20 or later.

## Format

The format is RFC 4180, with LF accepted wherever CRLF is:

1. Each record is on its own line, delimited by a line break (CRLF or LF).
2. The last record in the file may or may not have an ending line break.
3. Fields are separated by commas. Spaces are part of a field and are kept.
4. Each field may or may not be enclosed in double quotes.
5. Fields containing line breaks, double quotes, or commas are enclosed in double quotes.
6. A double quote inside a quoted field is escaped by another double quote: `"say ""hi"""` is the field `say "hi"`.

Records may have different numbers of fields; return them as they are.

## Errors

`parseCsv` throws a `SyntaxError` instead of guessing when the text is not valid CSV:

- A quoted field that is never closed. The message names the line the field starts on, counting from 1.
- Anything other than a comma, a line break, or the end of the text right after a closing quote, as in `"a"b,c`. The message names the line.

A double quote inside an unquoted field, as in `5" screen`, is kept as a character. Spreadsheets write such fields, and rejecting them would lose rows.

## Done when

- src/csv.mjs exports `parseCsv` as specified above.
- `npm test` passes, with tests in test/ for the format rules and both errors.
