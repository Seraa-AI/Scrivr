import sys, zipfile
out = sys.argv[1]
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
TEXT = "lorem ipsum dolor sit amet " * 8
# Styles: Ind (left 720), IndH (left 720 hanging 360), IndF (firstLine 360),
# NumSty (numbered through the style, with its own left 644), Chained (based on IndH, left 1000).
styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {W}>'
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
  '<w:style w:type="paragraph" w:styleId="Ind"><w:name w:val="Ind"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="IndH"><w:name w:val="IndH"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="IndF"><w:name w:val="IndF"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="360"/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="Chained"><w:name w:val="Chained"/><w:basedOn w:val="IndH"/><w:pPr><w:ind w:left="1000"/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="NumSty"><w:name w:val="NumSty"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="644"/></w:pPr></w:style>'
  '<w:style w:type="paragraph" w:styleId="NumStyH"><w:name w:val="NumStyH"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="644" w:hanging="200"/></w:pPr></w:style>'
  '</w:styles>')
lvl = lambda i, left, hang: f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%{i+1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{left}" w:hanging="{hang}"/></w:pPr></w:lvl>'
numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}>'
  f'<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>{lvl(0,1440,360)}{lvl(1,2160,360)}</w:abstractNum>'
  f'<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="multilevel"/>{lvl(0,1440,360)}</w:abstractNum>'
  '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>')
def p(label, style=None, num=None, ilvl=0, ind=None):
    ppr = ""
    if style: ppr += f'<w:pStyle w:val="{style}"/>'
    if num is not None: ppr += f'<w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num}"/></w:numPr>'
    if ind: ppr += f'<w:ind {ind}/>'
    return f'<w:p><w:pPr>{ppr}</w:pPr><w:r><w:t xml:space="preserve">{label} {TEXT}</w:t></w:r></w:p>'
cases = [
  ("T2-num0+style", "Ind", 0, 0),
  ("T3-num0", None, 0, 0),
  ("T4-num0+left", None, 0, 0, 'w:left="1000"'),
  ("T5-num0+styleH+left", "IndH", 0, 0, 'w:left="1000"'),
  ("L2-numstyleH", "NumStyH"),
  ("K2-numstyle", "NumSty"),
]
old_cases = [
  ("A-plain",),
  ("B-style", "Ind"),
  ("C-style+left", "Ind", None, 0, 'w:left="2138"'),
  ("D-styleH+left", "IndH", None, 0, 'w:left="2138"'),
  ("E-num", None, 1, 0),
  ("F-num+style", "Ind", 1, 0),
  ("G-num+left", None, 1, 0, 'w:left="2138"'),
  ("H-num+left+hang", None, 1, 0, 'w:left="714" w:hanging="357"'),
  ("I-num+first0", None, 1, 0, 'w:firstLine="0"'),
  ("J-num+styleH", "IndH", 1, 1),
  ("K-numstyle", "NumSty"),
  ("L-numstyleH", "NumStyH"),
  ("M-numstyle+directnum", "NumSty", 1, 1),
  ("N-right", None, None, 0, 'w:right="1440"'),
  ("O-start-end", None, None, 0, 'w:start="1440" w:end="720"'),
  ("P-hang+first", None, None, 0, 'w:left="1440" w:hanging="360" w:firstLine="720"'),
  ("Q-firstline", None, None, 0, 'w:left="3600" w:firstLine="720"'),
  ("R-styleF+left", "IndF", None, 0, 'w:left="1440"'),
  ("S-chained", "Chained"),
  ("T-num0+styleH", "IndH", 0, 0),
  ("U-num+left0", None, 1, 0, 'w:left="0"'),
  ("V-hang-past-left", None, None, 0, 'w:left="644" w:hanging="668"'),
  ("W-num+hang-only", None, 1, 0, 'w:hanging="720"'),
]
body = [p(*c) for c in cases]
doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
docrels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
           '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
           '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>')
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", ct); z.writestr("_rels/.rels", rels)
    z.writestr("word/document.xml", doc); z.writestr("word/_rels/document.xml.rels", docrels)
    z.writestr("word/numbering.xml", numbering); z.writestr("word/styles.xml", styles)
