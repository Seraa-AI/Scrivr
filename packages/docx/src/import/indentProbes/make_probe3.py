import sys, zipfile
out = sys.argv[1]
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
WORDS = " lorem ipsum dolor sit amet" * 12
lvl = '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>'
numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}>'
  f'<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>{lvl}</w:abstractNum>'
  '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>')
def p(label, ind=None, num=False, tabs=None):
    ppr = ('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' if num else '') + (f'<w:tabs>{tabs}</w:tabs>' if tabs else '') + (f'<w:ind {ind}/>' if ind else '')
    return f'<w:p><w:pPr>{ppr}</w:pPr><w:r><w:t xml:space="preserve">{label}{WORDS}</w:t></w:r></w:p>'
def cell(*paras):
    return ('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="9360"/></w:tblGrid>'
            f'<w:tr><w:tc><w:tcPr><w:tcW w:w="9360" w:type="dxa"/></w:tcPr>{"".join(paras)}</w:tc></w:tr></w:tbl>')
body = [
  p("A0x"),
  p("N1x", 'w:left="-720"'),
  p("N2x", 'w:left="-1440"'),
  p("N3x", 'w:left="-2000"'),
  p("N4x", 'w:left="644" w:hanging="668"'),
  p("N5x", 'w:left="0" w:hanging="720"'),
  p("N6x", 'w:left="0" w:hanging="2000"'),
  p("N7x", 'w:right="-720"'),
  cell(p("C0x"), p("C1x", 'w:left="-720"'), p("C2x", 'w:left="0" w:hanging="720"'), p("C3x", 'w:left="-3000"')),
  p("F0x", num=True),
  p("F1x", 'w:firstLine="360"', num=True),
  p("F2x", 'w:firstLine="0"', num=True),
  p("F3x", 'w:firstLine="1440"', num=True),
  p("T1x", num=True, tabs='<w:tab w:val="num" w:pos="1920"/>'),
  p("T2x", num=True, tabs='<w:tab w:val="left" w:pos="1920"/>'),
  p("T3x", num=True, tabs='<w:tab w:val="clear" w:pos="1440"/><w:tab w:val="left" w:pos="1920"/>'),
]
doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
docrels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
           '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", ct); z.writestr("_rels/.rels", rels)
    z.writestr("word/document.xml", doc); z.writestr("word/_rels/document.xml.rels", docrels); z.writestr("word/numbering.xml", numbering)
