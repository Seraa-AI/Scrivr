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
FONTS = [("Arial", 22), ("Calibri", 22), ("Times New Roman", 24), ("Courier New", 22), ("Georgia", 22), ("Verdana", 20), ("Cambria", 22), ("Book Antiqua", 22)]
def fontp(i, name, sz):
    rpr = f'<w:rPr><w:rFonts w:ascii="{name}" w:hAnsi="{name}"/><w:sz w:val="{sz}"/></w:rPr>'
    return f'<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r>{rpr}<w:t xml:space="preserve">G{i}x{LINE}</w:t></w:r></w:p>'
body = [fontp(i, n, sz) for i, (n, sz) in enumerate(FONTS)]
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
