import { jsPDF } from "jspdf";

export function createVendorIntegrationPdf(guideText, appendix) {
  const pdf = new jsPDF({ unit: "pt", format: "a4" });
  const margin = 44;
  const width = pdf.internal.pageSize.getWidth() - margin * 2;
  const bottom = pdf.internal.pageSize.getHeight() - margin;
  let y = margin;
  let fenced = false;

  const pageBreak = "\f";
  const content = appendix ? [guideText, pageBreak, appendix].join("\n") : guideText;
  for (const line of content.split(/\r?\n/)) {
    if (line === pageBreak) {
      pdf.addPage();
      y = margin;
      continue;
    }
    if (line.startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    if (/^\|[\s|:-]+\|$/.test(line)) continue;
    if (!line) {
      y += 8;
      continue;
    }

    const title = !fenced && line.startsWith("# ");
    const heading = !fenced && /^#{2,3} /.test(line);
    const code = fenced || /^(?:\s|[{}]|GET |POST |X-API-Key:|Content-Type:)/.test(line);
    const size = title ? 21 : heading ? 14 : code ? 9 : 10;
    const lineHeight = size + 4;
    pdf.setFont(code ? "courier" : "helvetica", title || heading ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(...(title || heading ? [23, 53, 87] : [28, 37, 48]));

    const text = code ? line : line.replace(/^#{1,3} /, "").replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^\| | \|$/g, "");
    const rows = pdf.splitTextToSize(text, width);
    const keepWithNext = heading ? 16 : 0;
    if (y + lineHeight * rows.length + keepWithNext > bottom && y > margin) {
      pdf.addPage();
      y = margin;
    }
    for (const row of rows) {
      if (y + lineHeight > bottom) {
        pdf.addPage();
        y = margin;
      }
      pdf.text(row, margin, y, { baseline: "top" });
      y += lineHeight;
    }
  }

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    pdf.setTextColor(90);
    pdf.text(`${page} / ${pages}`, width + margin, bottom + 22, { align: "right" });
  }
  return pdf;
}
