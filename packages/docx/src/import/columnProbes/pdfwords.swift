import PDFKit
let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
for i in 0..<doc.pageCount {
  let page = doc.page(at: i)!; let text = (page.string ?? "") as NSString
  let re = try! NSRegularExpression(pattern: "\\S+")
  for m in re.matches(in: text as String, range: NSRange(location: 0, length: text.length)) {
    let f = page.selection(for: NSRange(location: m.range.location, length: 1))!.bounds(for: page)
    print("\(i+1)\t\(String(format: "%.1f\t%.1f", f.minX, page.bounds(for: .mediaBox).height - f.maxY))\t\(text.substring(with: m.range))")
  }
}
