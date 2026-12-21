/**
 * File downloads from the browser: CSV and JSON exports of data a page is
 * showing. `toCsv` is pure; the `download*` helpers need a DOM.
 */

/** A CSV cell value. `null` and `undefined` become an empty cell. */
export type CsvValue = string | number | boolean | null | undefined

/** A field holding a comma, a quote or a line break is quoted (RFC 4180). */
const NEEDS_QUOTES = /[",\r\n]/

/**
 * Text starting with one of these runs as a *formula* when the file is opened
 * in a spreadsheet. Exported rows carry device-reported values — a serial, a
 * name, a position — so a device reporting `=cmd|…` would otherwise become an
 * executable cell on whichever machine opens the export. A leading apostrophe
 * makes a spreadsheet show it as plain text; numbers are untouched.
 */
const FORMULA_START = /^[=+\-@\t\r]/

/**
 * One cell: quoted where the format demands it, and defused where a
 * spreadsheet would otherwise execute it.
 */
const csvCell = (value: CsvValue): string => {
  const raw = value === null || value === undefined ? '' : String(value)
  const text = typeof value === 'string' && FORMULA_START.test(raw) ? `'${raw}` : raw
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * Rows of objects as CSV text. Columns are `columns` when given (which also
 * orders and filters them), else the keys of the first row; a header line
 * names them.
 *
 * @example
 * ```ts
 * toCsv([{ miner: 'a1', hashrate: 110 }]) // "miner,hashrate\na1,110"
 * toCsv(rows, ['ts', 'power_w'])            // only those columns, in that order
 * ```
 *
 * @category utils
 */
export const toCsv = <Row extends Record<string, CsvValue>>(
  rows: readonly Row[],
  columns: readonly (keyof Row & string)[] = Object.keys(rows[0] ?? {}) as (keyof Row & string)[],
): string =>
  [
    columns.map(csvCell).join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')),
  ].join('\n')

/**
 * Saves `blob` as a file named `filename` through the browser's download: the
 * one every other `download*` helper ends in. Use it directly for bytes that
 * are not text, such as an archive a route answered with.
 *
 * @example
 * ```ts
 * downloadBlob(await mdkFetch<Blob>(url), 'miner-logs.tar.gz')
 * ```
 *
 * @category utils
 */
export const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Revoking in the same task can cancel the download before it starts
  // (Safari), so the URL is released once the click has been handled.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

// `filename*=UTF-8''<percent-encoded>` (RFC 5987), and the plain form. A quoted
// plain name runs to its closing quote, so it may hold a semicolon or an
// escaped quote; a bare one ends at the next semicolon.
const ENCODED_FILE_NAME = /filename\*=UTF-8''([^;]+)/i
const QUOTED_FILE_NAME = /filename="((?:[^"\\]|\\.)*)"/i
const BARE_FILE_NAME = /filename="?([^";]+)/i

/**
 * The file name a `Content-Disposition` header gives, preferring the RFC 5987
 * `filename*` form; undefined without one, so the caller can fall back to its
 * own name.
 *
 * @example
 * ```ts
 * fileNameFromContentDisposition('attachment; filename="logs.tar.gz"') // "logs.tar.gz"
 * fileNameFromContentDisposition(null)                                  // undefined
 * ```
 *
 * @category utils
 */
export const fileNameFromContentDisposition = (header: string | null): string | undefined => {
  if (header === null) return undefined
  const encoded = ENCODED_FILE_NAME.exec(header)?.[1]
  if (encoded !== undefined) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {
      // A malformed encoding falls through to the plain form.
    }
  }
  const quoted = QUOTED_FILE_NAME.exec(header)?.[1]
  if (quoted !== undefined && quoted !== '') return quoted.replace(/\\(.)/g, '$1').trim()
  return BARE_FILE_NAME.exec(header)?.[1]?.trim()
}

/**
 * Saves `text` as a file named `filename` through the browser's download. Like
 * `downloadCsv` and `downloadJson`, it takes the content first.
 *
 * @category utils
 */
export const downloadText = (text: string, filename = 'export.txt', type = 'text/plain'): void =>
  downloadBlob(new Blob([text], { type }), filename)

/**
 * Downloads rows of objects as a CSV file (see {@link toCsv} for the columns).
 *
 * @category utils
 */
export const downloadCsv = <Row extends Record<string, CsvValue>>(
  rows: readonly Row[],
  filename = 'export.csv',
  columns?: readonly (keyof Row & string)[],
): void => downloadText(toCsv(rows, columns), filename, 'text/csv')

/**
 * Downloads `data` as a pretty-printed JSON file.
 *
 * @category utils
 */
export const downloadJson = (data: unknown, filename = 'export.json'): void =>
  downloadText(JSON.stringify(data, null, 2), filename, 'application/json')

/**
 * One CSV column of a {@link toCsvColumns} export: its header and how a row
 * fills it.
 *
 * The column-spec form exists beside {@link toCsv} because the two serve
 * different callers. `toCsv` takes rows that are already flat records and uses
 * their keys as headers. This one takes a typed extractor per column, so a
 * caller can name the unit in the header, pull a value out of a nested shape,
 * and round it — without first flattening everything into a record.
 *
 * Numbers go in plain, with no unit and no thousands separator, so a
 * spreadsheet can sum them. `undefined` leaves the field empty, which is not
 * the same as a zero.
 *
 * @category utils
 */
export type CsvColumn<Row> = {
  header: string
  value: (row: Row) => string | number | undefined
}

/**
 * A number rounded for a CSV field; undefined stays empty.
 *
 * @category utils
 */
export const csvNumber = (value: number | undefined, fractionDigits: number): number | undefined =>
  value === undefined ? undefined : Number(value.toFixed(fractionDigits))

/**
 * Rows as CSV text through a column spec: a header line, then one line per
 * row, CRLF-separated as RFC 4180 asks. Cells are defused and quoted by the
 * same rules as {@link toCsv}.
 *
 * Text only — writing it to a file is {@link downloadText}'s job.
 *
 * @category utils
 */
export const toCsvColumns = <Row>(columns: CsvColumn<Row>[], rows: Row[]): string =>
  [
    columns.map((column) => csvCell(column.header)),
    ...rows.map((row) => columns.map((column) => csvCell(column.value(row)))),
  ]
    .map((fields) => fields.join(','))
    .join('\r\n')

/**
 * Downloads rows as a CSV file through a column spec (see {@link toCsvColumns}),
 * the column-spec counterpart of {@link downloadCsv}.
 *
 * @example
 * ```ts
 * downloadCsvColumns(MINER_COLUMNS, miners, 'miners.csv')
 * ```
 *
 * @category utils
 */
export const downloadCsvColumns = <Row>(
  columns: CsvColumn<Row>[],
  rows: Row[],
  filename = 'export.csv',
): void => downloadText(toCsvColumns(columns, rows), filename, 'text/csv;charset=utf-8')
