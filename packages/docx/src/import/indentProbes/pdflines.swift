// Prints each text line of a PDF with the x of its first glyph from the page's left edge and the y of its top from the page's top, in points.
import PDFKit
let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
for i in 0..<doc.pageCount {
  let page = doc.page(at: i)!
  guard let text = page.string else { continue }
  var offset = 0
  for line in text.components(separatedBy: "\n") {
    let length = (line as NSString).length
    if length > 0, let first = page.selection(for: NSRange(location: offset, length: 1)) {
      let box = first.bounds(for: page)
      print(String(format: "%.1f\t%.1f\t%@", box.minX, page.bounds(for: .mediaBox).height - box.maxY, line))
    }
    offset += length + 1
  }
}
// Then, for each case label (a token ending in "x", e.g. "N1x"), the x where it is drawn.
for i in 0..<doc.pageCount {
  let page = doc.page(at: i)!
  let text = (page.string ?? "") as NSString
  let regex = try! NSRegularExpression(pattern: "[A-Z][0-9]+x")
  for match in regex.matches(in: text as String, range: NSRange(location: 0, length: text.length)) {
    if let sel = page.selection(for: match.range) {
      print(String(format: "LABEL %@\t%.1f\t%.1f", text.substring(with: match.range), sel.bounds(for: page).minX, sel.bounds(for: page).minY))
    }
  }
}
