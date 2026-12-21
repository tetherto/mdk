// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CsvColumn } from '../download-utils'
import {
  csvNumber,
  downloadBlob,
  downloadCsv,
  downloadCsvColumns,
  downloadJson,
  downloadText,
  fileNameFromContentDisposition,
  toCsv,
  toCsvColumns,
} from '../download-utils'

describe('toCsv', () => {
  it('writes a header from the first row, then one line per row', () => {
    expect(
      toCsv([
        { miner: 'a1', hashrate: 110 },
        { miner: 'a2', hashrate: 98.5 },
      ]),
    ).toBe('miner,hashrate\na1,110\na2,98.5')
  })

  it('takes, orders and filters the columns when given', () => {
    expect(toCsv([{ a: 1, b: 2, c: 3 }], ['c', 'a'])).toBe('c,a\n3,1')
  })

  it('quotes cells holding a comma, a quote or a line break', () => {
    expect(toCsv([{ note: 'a,b' }, { note: 'say "hi"' }, { note: 'two\nlines' }])).toBe(
      'note\n"a,b"\n"say ""hi"""\n"two\nlines"',
    )
  })

  it('leaves null and undefined cells empty', () => {
    expect(toCsv([{ a: null, b: undefined, c: 0 }])).toBe('a,b,c\n,,0')
  })

  it('is just a header line (or nothing) without rows', () => {
    expect(toCsv([], ['a', 'b'])).toBe('a,b')
    expect(toCsv([])).toBe('')
  })
})

describe('downloadCsv / downloadJson', () => {
  afterEach(() => vi.restoreAllMocks())

  const captureDownload = () => {
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob)
      return 'blob:x'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    return { blobs, click }
  }

  it('downloads CSV under the given name', async () => {
    const { blobs, click } = captureDownload()
    downloadCsv([{ a: 1 }], 'rows.csv')
    expect(click).toHaveBeenCalledOnce()
    expect(blobs[0]?.type).toBe('text/csv')
    expect(await blobs[0]?.text()).toBe('a\n1')
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('rows.csv')
  })

  it('downloads text, content first like the others', async () => {
    const { blobs, click } = captureDownload()
    downloadText('hello', 'note.txt')
    expect(await blobs[0]?.text()).toBe('hello')
    expect(blobs[0]?.type).toBe('text/plain')
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('note.txt')
  })

  it('downloads pretty-printed JSON', async () => {
    const { blobs } = captureDownload()
    downloadJson({ a: 1 })
    expect(blobs[0]?.type).toBe('application/json')
    expect(await blobs[0]?.text()).toBe('{\n  "a": 1\n}')
  })

  it('downloads a blob as it is, under the given name', async () => {
    const { blobs, click } = captureDownload()
    const archive = new Blob([new Uint8Array([31, 139, 8])], { type: 'application/gzip' })
    downloadBlob(archive, 'logs.tar.gz')
    expect(blobs[0]).toBe(archive)
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('logs.tar.gz')
  })

  it('downloads a column-spec CSV', async () => {
    const { blobs, click } = captureDownload()
    downloadCsvColumns<{ w: number }>(
      [{ header: 'Power (W)', value: (row) => row.w }],
      [{ w: 3248 }],
      'rows.csv',
    )
    expect(blobs[0]?.type).toBe('text/csv;charset=utf-8')
    expect(await blobs[0]?.text()).toBe('Power (W)\r\n3248')
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('rows.csv')
  })
})

describe('csvCell, through toCsv', () => {
  it('defuses a value a spreadsheet would run as a formula', () => {
    // Exported rows carry device-reported values. Without this, opening an
    // export would execute whatever a device put in its serial.
    for (const dangerous of ['=1+1', '+1', '-1', '@SUM(A1)']) {
      expect(toCsv([{ serial: dangerous }])).toContain(`'${dangerous}`)
    }
  })

  it('leaves numbers alone, so they stay summable', () => {
    expect(toCsv([{ v: -1 }])).toContain('-1')
  })

  it('still quotes a field holding a comma, a quote or a line break', () => {
    expect(toCsv([{ v: 'a,b' }])).toContain('"a,b"')
    expect(toCsv([{ v: 'a"b' }])).toContain('"a""b"')
  })
})

describe('toCsvColumns', () => {
  type Row = { name: string; value?: number }
  const columns: CsvColumn<Row>[] = [
    { header: 'Name', value: (row) => row.name },
    { header: 'Value (kW)', value: (row) => row.value },
  ]

  it('names the unit in the header and writes a plain number', () => {
    expect(toCsvColumns(columns, [{ name: 'a', value: 3.25 }])).toBe('Name,Value (kW)\r\na,3.25')
  })

  it('leaves an undefined field empty, which is not a zero', () => {
    expect(toCsvColumns(columns, [{ name: 'a' }])).toBe('Name,Value (kW)\r\na,')
  })

  it('defuses a formula the same way the row form does', () => {
    expect(toCsvColumns(columns, [{ name: '=1+1' }])).toContain("'=1+1")
  })
})

describe('csvNumber', () => {
  it('rounds to the decimals asked for', () => {
    expect(csvNumber(3.249_9, 2)).toBe(3.25)
  })

  it('stays undefined rather than becoming zero', () => {
    expect(csvNumber(undefined, 2)).toBe(undefined)
  })
})

describe('fileNameFromContentDisposition', () => {
  it('reads the plain form, quoted or not', () => {
    expect(fileNameFromContentDisposition('attachment; filename="logs.tar.gz"')).toBe('logs.tar.gz')
    expect(fileNameFromContentDisposition('attachment; filename=logs.tar.gz')).toBe('logs.tar.gz')
  })

  it('keeps a semicolon and an escaped quote inside a quoted name', () => {
    expect(fileNameFromContentDisposition('attachment; filename="report;2026.csv"')).toBe(
      'report;2026.csv',
    )
    expect(
      fileNameFromContentDisposition('attachment; filename="the \\"big\\" one.csv"; size=4'),
    ).toBe('the "big" one.csv')
  })

  it('prefers the RFC 5987 form and decodes it', () => {
    expect(
      fileNameFromContentDisposition(
        `attachment; filename="plain.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9.txt`,
      ),
    ).toBe('résumé.txt')
  })

  it('falls back to the plain form when the encoded one is malformed', () => {
    expect(
      fileNameFromContentDisposition(`attachment; filename="plain.txt"; filename*=UTF-8''%E0%A4%A`),
    ).toBe('plain.txt')
  })

  it('is undefined without a header or a name in it', () => {
    expect(fileNameFromContentDisposition(null)).toBeUndefined()
    expect(fileNameFromContentDisposition('inline')).toBeUndefined()
  })
})
