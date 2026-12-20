/**
 * Builds the printable logs offered on the template pages: one PDF per sheet
 * and paper size (A4 and US Letter), drawn with pdf-lib (no browser needed),
 * plus CSV templates whose headers match the app's CSV import, so a filled-in
 * sheet can be imported as it is.
 *
 * Not part of `npm run build`: the files only change when a sheet changes.
 * Run `npm run build:printables` and commit what it writes to downloads/.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'downloads')

const PAPERS = {
  a4: { size: [595.28, 841.89], label: 'A4' },
  letter: { size: [612, 792], label: 'Letter' },
}

// A field is a label followed by a line to write on, or a list of check
// boxes: ['Unit', ['km', 'mi']].
const SHEETS = {
  'mileage-log': {
    title: 'Mileage log',
    landscape: false,
    rows: 24,
    fields: ['Vehicle', 'Plate / registration', 'Period', ['Unit', ['km', 'mi']]],
    cols: [
      ['Date', 11], ['Start reading', 13], ['End reading', 13], ['Distance', 10],
      ['Business / Personal', 11], ['Destination and reason', 42],
    ],
    totals: ['Total distance', 'Business distance', 'Business %'],
    hint: 'Distance = end reading - start reading. Business % = business distance ÷ total distance × 100. ' +
      'Write readings from the odometer (ODO), not the trip meter.',
  },
  'maintenance-log': {
    title: 'Car maintenance log',
    landscape: true,
    rows: 15,
    fields: ['Vehicle', 'Plate / registration', 'Year and model', ['Unit', ['km', 'mi']]],
    cols: [
      ['Date', 9], ['Odometer', 10], ['Work done', 27], ['Parts and fluids', 18],
      ['Done by', 12], ['Cost', 8], ['Next due (date or reading)', 16],
    ],
    hint: 'Keep the invoices with this sheet. A dated service history with odometer readings ' +
      "supports the car's mileage and value when you sell.",
  },
  'fuel-log': {
    title: 'Fuel log',
    landscape: true,
    rows: 15,
    fields: ['Vehicle', 'Plate / registration', ['Distance', ['km', 'mi']], ['Fuel', ['liters', 'gallons']]],
    cols: [
      ['Date', 9], ['Odometer', 11], ['Fuel added', 10], ['Full tank?', 8], ['Cost', 9],
      ['Distance since last full', 14], ['Fuel since last full', 13], ['Economy', 10], ['Note', 16],
    ],
    hint: 'Economy is only exact between two full fill-ups: add up the fuel of every fill since the last full tank, ' +
      'including partial ones. Distance per unit of fuel = distance ÷ fuel. Liters per 100 km = fuel ÷ distance × 100.',
  },
}

const INK = rgb(0.07, 0.07, 0.07)
const GREY = rgb(0.4, 0.4, 0.4)
const LINE = rgb(0.6, 0.6, 0.6)
const HEAD = rgb(0.93, 0.95, 0.97)

/** Split text into lines no wider than `width`. */
function wrap(font, size, text, width) {
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next
    else { lines.push(line); line = word }
  }
  if (line) lines.push(line)
  return lines
}

async function sheetPdf(sheet, paper) {
  const doc = await PDFDocument.create()
  doc.setTitle(`${sheet.title} (${paper.label})`)
  doc.setAuthor('Odometer, odometer.pro')
  doc.setCreator('odometer.pro')
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const [w, h] = sheet.landscape ? [paper.size[1], paper.size[0]] : paper.size
  const page = doc.addPage([w, h])
  const m = 34
  const inner = w - 2 * m
  let y = h - m

  // Header: title left, brand right, rule under both.
  page.drawText(sheet.title, { x: m, y: y - 16, size: 16, font: bold, color: INK })
  const brand = 'Odometer · free printable from odometer.pro'
  page.drawText(brand, { x: w - m - regular.widthOfTextAtSize(brand, 8.5), y: y - 14, size: 8.5, font: regular, color: GREY })
  y -= 24
  page.drawLine({ start: { x: m, y }, end: { x: w - m, y }, thickness: 1.5, color: INK })
  y -= 22

  // Fields: four across, each a label over a writing line (or check boxes).
  const gap = 16
  const fw = (inner - gap * (sheet.fields.length - 1)) / sheet.fields.length
  sheet.fields.forEach((f, i) => {
    const x = m + i * (fw + gap)
    if (Array.isArray(f)) {
      const [label, options] = f
      let cx = x
      page.drawText(label, { x: cx, y, size: 8.5, font: regular, color: GREY })
      cx += regular.widthOfTextAtSize(label, 8.5) + 10
      for (const opt of options) {
        page.drawRectangle({ x: cx, y: y - 1, width: 8, height: 8, borderColor: GREY, borderWidth: 0.8 })
        cx += 12
        page.drawText(opt, { x: cx, y, size: 8.5, font: regular, color: GREY })
        cx += regular.widthOfTextAtSize(opt, 8.5) + 12
      }
    } else {
      page.drawText(f, { x, y, size: 8.5, font: regular, color: GREY })
    }
    page.drawLine({ start: { x, y: y - 8 }, end: { x: x + fw, y: y - 8 }, thickness: 0.6, color: LINE })
  })
  y -= 26

  // Table: header row with wrapped labels, then empty rows.
  const total = sheet.cols.reduce((s, [, p]) => s + p, 0)
  const widths = sheet.cols.map(([, p]) => (p / total) * inner)
  const headSize = 7.5
  const headLines = sheet.cols.map(([t], i) => wrap(bold, headSize, t, widths[i] - 8))
  const headH = Math.max(...headLines.map((l) => l.length)) * 9 + 8
  const footerSpace = (sheet.totals ? 26 : 0) + 46
  const rowH = (y - headH - m - footerSpace) / sheet.rows
  let x = m
  sheet.cols.forEach((_, i) => {
    page.drawRectangle({ x, y: y - headH, width: widths[i], height: headH, color: HEAD, borderColor: rgb(0.45, 0.45, 0.45), borderWidth: 0.8 })
    headLines[i].forEach((line, j) => {
      page.drawText(line, { x: x + 4, y: y - headH + 5 + (headLines[i].length - 1 - j) * 9, size: headSize, font: bold, color: INK })
    })
    x += widths[i]
  })
  y -= headH
  for (let r = 0; r < sheet.rows; r++) {
    x = m
    for (const cw of widths) {
      page.drawRectangle({ x, y: y - rowH, width: cw, height: rowH, borderColor: LINE, borderWidth: 0.6 })
      x += cw
    }
    y -= rowH
  }

  // Totals (mileage log only), then the hint and the footer note.
  y -= 18
  if (sheet.totals) {
    const tw = inner / sheet.totals.length
    sheet.totals.forEach((t, i) => {
      const tx = m + i * tw
      page.drawText(t, { x: tx, y, size: 9, font: regular, color: INK })
      const lx = tx + regular.widthOfTextAtSize(t, 9) + 6
      page.drawLine({ start: { x: lx, y: y - 2 }, end: { x: tx + tw - 14, y: y - 2 }, thickness: 0.6, color: GREY })
    })
    y -= 22
  }
  for (const line of wrap(regular, 7.5, sheet.hint, inner)) {
    page.drawText(line, { x: m, y, size: 7.5, font: regular, color: GREY })
    y -= 10
  }
  const note = 'Prefer an app? Odometer keeps this log on your phone and adds it up for you: odometer.pro'
  page.drawText(note, { x: w - m - regular.widthOfTextAtSize(note, 7), y: m - 14, size: 7, font: regular, color: GREY })

  return doc.save({ useObjectStreams: true })
}

// Headers exactly as the app's ImportService expects them (trips, then
// expenses). No sample row: it would be imported as a real entry.
const CSVS = {
  'mileage-log-template.csv': 'Date,Start Odometer,End Odometer,Distance,Purpose,Note\n',
  'maintenance-log-template.csv': 'Date,Category,Amount,Description,Volume,Odometer\n',
  'fuel-log-template.csv': 'Date,Category,Amount,Description,Volume,Odometer\n',
}

await mkdir(OUT, { recursive: true })
for (const [slug, sheet] of Object.entries(SHEETS)) {
  for (const [key, paper] of Object.entries(PAPERS)) {
    await writeFile(join(OUT, `${slug}-${key}.pdf`), await sheetPdf(sheet, paper))
    console.log(`  downloads/${slug}-${key}.pdf`)
  }
}
for (const [name, body] of Object.entries(CSVS)) {
  await writeFile(join(OUT, name), body)
  console.log(`  downloads/${name}`)
}
