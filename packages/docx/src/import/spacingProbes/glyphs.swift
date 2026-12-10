// For each case label, the box of its first glyph: x, and the glyph's bottom from the page's top, in points.
import PDFKit
let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
for i in 0..<doc.pageCount {
  let page = doc.page(at: i)!
  let text = (page.string ?? "") as NSString
  let height = page.bounds(for: .mediaBox).height
  let regex = try! NSRegularExpression(pattern: "[A-Z][0-9]+x")
  for match in regex.matches(in: text as String, range: NSRange(location: 0, length: text.length)) {
    let box = page.characterBounds(at: match.range.location)
    print(String(format: "GLYPH %@\tx=%.2f\ttop=%.2f\tbottom=%.2f", text.substring(with: match.range), box.minX, height - box.maxY, height - box.minY))
  }
}
