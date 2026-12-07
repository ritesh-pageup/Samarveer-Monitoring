import ExcelJS from 'exceljs';
import { formatCell, istTimeFraction } from './format.js';

// Excel: real numbers so totals/sorting work in Excel. Durations are day fractions shown as [h]:mm,
// times are IST time-of-day values, percentages plain numbers with a % format.
const XLSX_FMT = { duration: '[h]:mm', time: 'hh:mm', date: 'dd-mmm-yyyy', percent: '0.0"%"', int: '0' };

function xlsxValue(type, v) {
  if (v === null || v === undefined || v === '') return null;
  switch (type) {
    case 'duration': return v / 86400;
    case 'time': return istTimeFraction(v);
    case 'date': return new Date(`${v}T00:00:00Z`);
    case 'percent': case 'int': return Number(v);
    default: return String(v);
  }
}

/** @returns {Promise<Buffer>} */
export async function renderXlsx(spec, subtitle) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Monitoring Admin';
  wb.created = new Date();
  const ws = wb.addWorksheet(spec.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.addRow([spec.title]).font = { bold: true, size: 14 };
  ws.addRow([subtitle]).font = { color: { argb: 'FF6B7280' } };
  ws.addRow([]);
  const header = ws.addRow(spec.columns.map((c) => c.label));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    cell.border = { bottom: { style: 'thin' } };
  });
  for (const r of spec.rows) {
    const row = ws.addRow(spec.columns.map((c) => xlsxValue(c.type, r.values[c.key])));
    spec.columns.forEach((c, i) => { if (XLSX_FMT[c.type]) row.getCell(i + 1).numFmt = XLSX_FMT[c.type]; });
    if (r.kind !== 'row') {
      row.font = { bold: true };
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.kind === 'total' ? 'FFDBEAFE' : 'FFF3F4F6' } };
      });
    }
  }
  if (spec.notes?.length) {
    ws.addRow([]);
    for (const n of spec.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF4B5563' } };
  }
  spec.columns.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.type === 'text' ? (c.key === 'name' ? 26 : 18) : c.type === 'date' ? 13 : 11;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// PDF: pdfmake with the built-in Helvetica (no font files to ship). Helvetica covers Latin text; names in
// other scripts (e.g. Devanagari) would need an embedded font.
let pdfmakeReady;
async function pdfmake() {
  // webpackIgnore: load the real package at runtime. Bundled by Next.js (core is a transpiled package, so
  // serverExternalPackages doesn't apply), pdfmake's font loading breaks ("path ... instance of URL").
  pdfmakeReady ??= import(/* webpackIgnore: true */ 'pdfmake').then((m) => {
    const pm = m.default ?? m;
    pm.setFonts({ Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' } });
    pm.setUrlAccessPolicy?.(() => false); // never fetch remote resources
    return pm;
  });
  return pdfmakeReady;
}

/** @returns {Promise<Buffer>} */
export async function renderPdf(spec, subtitle, generatedAt = new Date()) {
  const pm = await pdfmake();
  const numeric = (t) => ['duration', 'percent', 'int', 'time'].includes(t);
  const body = [
    spec.columns.map((c) => ({ text: c.label, style: 'th', alignment: numeric(c.type) ? 'right' : 'left' })),
    ...spec.rows.map((r) => spec.columns.map((c) => ({
      text: formatCell(c.type, r.values[c.key]),
      alignment: numeric(c.type) ? 'right' : 'left',
      bold: r.kind !== 'row',
      fillColor: r.kind === 'total' ? '#dbeafe' : r.kind === 'subtotal' ? '#f3f4f6' : undefined,
    }))),
  ];
  const doc = {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [28, 54, 28, 36],
    defaultStyle: { font: 'Helvetica', fontSize: 8 },
    info: { title: `${spec.title} - ${spec.period.label}` },
    header: { margin: [28, 18, 28, 0], columns: [
      { text: spec.title, bold: true, fontSize: 13 },
      { text: subtitle, alignment: 'right', fontSize: 8, color: '#4b5563' },
    ] },
    footer: (page, pages) => ({ margin: [28, 8, 28, 0], columns: [
      { text: `Generated ${generatedAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`, fontSize: 7, color: '#6b7280' },
      { text: `Page ${page} of ${pages}`, alignment: 'right', fontSize: 7, color: '#6b7280' },
    ] }),
    content: [
      body.length > 1
        ? { table: { headerRows: 1, widths: spec.columns.map((c) => (c.key === 'name' ? '*' : 'auto')), body }, layout: 'lightHorizontalLines' }
        : { text: 'No data for this period and filters.', italics: true },
      ...(spec.notes || []).map((n) => ({ text: n, italics: true, color: '#4b5563', margin: [0, 6, 0, 0] })),
    ],
    styles: { th: { bold: true, fillColor: '#e5e7eb' } },
  };
  return pm.createPdf(doc).getBuffer();
}
