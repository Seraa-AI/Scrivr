import sys, zipfile
out = sys.argv[1]
MODE = sys.argv[2] if len(sys.argv) > 2 else None
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
LINE = " lorem ipsum dolor sit amet" * 12
LINE = " lorem ipsum dolor sit amet" * 12
styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}>'
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
  '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
  '</w:styles>')
def p(label, spacing=None, long=False):
    ppr = f'<w:spacing {spacing}/>' if spacing else ''
    return f'<w:p><w:pPr>{ppr}</w:pPr><w:r><w:t xml:space="preserve">{label}{LINE if long else ""}</w:t></w:r></w:p>'
IND = '<w:ind w:left="1440"/>'
def q(label, spacing):
    return f'<w:p><w:pPr><w:spacing {spacing}/>{IND}</w:pPr><w:r><w:t xml:space="preserve">{label}</w:t></w:r></w:p>'
body = [
  p("P1x"), q("H1x", 'w:line="120" w:lineRule="auto"'), q("H2x", 'w:line="120" w:lineRule="auto"'), p("Q1x"),
  p("P2x"), q("E1x", 'w:line="192" w:lineRule="auto"'), q("E2x", 'w:line="192" w:lineRule="auto"'), p("Q2x"),
  p("P3x"), q("S1x", 'w:line="240" w:lineRule="auto"'), q("S2x", 'w:line="240" w:lineRule="auto"'), p("Q3x"),
  p("B1x", 'w:beforeLines="100"'),
  p("B2x", 'w:afterLines="50"'),
  p("B3x"),
  p("B4x", 'w:before="480" w:beforeLines="100"'),
  p("B5x", 'w:before="0" w:beforeLines="200"'),
  p("B6x", 'w:line="480" w:lineRule="auto" w:beforeLines="100"'),
  p("B7x"),
  f'<w:p><w:pPr><w:spacing w:beforeLines="100"/><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">C1x</w:t></w:r></w:p>',
  f'<w:p><w:pPr><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">C2x</w:t></w:r></w:p>',
  f'<w:p><w:pPr><w:spacing w:beforeLines="100"/><w:rPr><w:sz w:val="40"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">C3x</w:t></w:r></w:p>',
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
