import sys, zipfile
out = sys.argv[1]
MODE = sys.argv[2] if len(sys.argv) > 2 else None
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
LINE = " lorem ipsum dolor sit amet" * 12
styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}>'
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
  '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
  '<w:style w:type="paragraph" w:styleId="Ctx"><w:name w:val="Ctx"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/><w:contextualSpacing/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="Ctx2"><w:name w:val="Ctx2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240"/><w:contextualSpacing/></w:pPr></w:style>'
  '</w:styles>')
def p(label, spacing=None, style=None, long=False, extra="", runs=None):
    ppr = (f'<w:pStyle w:val="{style}"/>' if style else '') + extra + (f'<w:spacing {spacing}/>' if spacing else '')
    body = runs if runs is not None else f'<w:r><w:t xml:space="preserve">{label}{LINE if long else ""}</w:t></w:r>'
    return f'<w:p><w:pPr>{ppr}</w:pPr>{body}</w:p>'
big = lambda label: f'<w:r><w:t xml:space="preserve">{label} small </w:t></w:r><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">BIG</w:t></w:r><w:r><w:t xml:space="preserve"> small{LINE}</w:t></w:r>'
ctx = '<w:contextualSpacing/>'
cell = lambda inner: ('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="9360"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="9360" w:type="dxa"/></w:tcPr>' + inner + '</w:tc></w:tr></w:tbl>')
body = [
  p("K0x"),
  p("K1ax", 'w:after="240"', extra=ctx), p("K1bx"),
  p("K2ax", 'w:after="240"'), p("K2bx", 'w:before="240"', extra=ctx),
  p("K3ax", 'w:after="240"', extra=ctx), p("K3bx", 'w:before="480"', extra=ctx),
  p("K4ax", 'w:after="240"', extra=ctx), p("K4bx", style="Ctx"),
  p("E0x"),
  p("E1x", 'w:line="160" w:lineRule="exact"', long=True),
  p("E2x", 'w:line="480" w:lineRule="exact"', long=True),
  p("E3x"),
  cell(p("T1x", 'w:beforeAutospacing="1" w:afterAutospacing="1"') + p("T2x", 'w:beforeAutospacing="1" w:afterAutospacing="1"')),
  p("T3x"),
]
doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + ('<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' if MODE else '') + '</Types>')
rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
docrels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
           '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
           + ('<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' if MODE else '') + '</Relationships>')
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", ct); z.writestr("_rels/.rels", rels)
    z.writestr("word/document.xml", doc); z.writestr("word/_rels/document.xml.rels", docrels); z.writestr("word/styles.xml", styles)
    if MODE: z.writestr("word/settings.xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings {W}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="{MODE}"/></w:compat></w:settings>')
