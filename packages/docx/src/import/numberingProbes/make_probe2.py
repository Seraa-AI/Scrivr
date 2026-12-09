import sys, zipfile
out = sys.argv[1]
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
def lvl(ilvl, text, restart=None):
    r = f'<w:lvlRestart w:val="{restart}"/>' if restart is not None else ""
    return (f'<w:lvl w:ilvl="{ilvl}"><w:start w:val="1"/><w:numFmt w:val="decimal"/>{r}'
            f'<w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{720*(ilvl+1)}" w:hanging="360"/></w:pPr></w:lvl>')
TXT = ["%1.", "%1.%2.", "%1.%2.%3.", "%1.%2.%3.%4."]
def levels(restarts):  # restarts: {ilvl: val}
    return "".join(lvl(i, TXT[i], restarts.get(i)) for i in range(4))
abstracts = {
    24: levels({3: 2}),   # Q24: lvlRestart 2 on ilvl 3: ilvl 0 and 1 both restart it
    25: levels({1: 1}),   # Q25: lvlRestart equal to the level: no number drawn
    26: levels({2: 3}),   # Q26: lvlRestart past the level: no number drawn
    27: levels({2: 2}),   # Q27: P2b again: no number drawn
    10: levels({}),       # S: nums 11, 12 and 13 (startOverride) count as one
}
nums = {24: (24, None), 25: (25, None), 26: (26, None), 27: (27, None), 11: (10, None), 12: (10, None), 13: (10, 1)}
def p(text, num=None, ilvl=0):
    ppr = f'<w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num}"/></w:numPr>' if num is not None else ""
    return f'<w:p><w:pPr>{ppr}</w:pPr><w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'
body = [p("PROBE2-START")]
seqs = {24: [0,1,3,3,2,3,0,3,1,3], 25: [0,1,1,0,1], 26: [0,1,2,2,1,2,0,2], 27: [0,1,2,2,1,2]}
for n, seq in seqs.items():
    body.append(p(f"sep Q{n}"))
    body += [p(f"Q{n}-{i}-L{l}", n, l) for i, l in enumerate(seq)]
body += [p("sep S"), p("S-a", 11), p("S-b", 11), p("S-c", 13), p("S-d", 13), p("S-e", 11), p("S-f", 12), p("S-g", 13)]
body.append(p("PROBE2-END"))
doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(body)}<w:sectPr/></w:body></w:document>'
def num(n, a, override):
    o = f'<w:lvlOverride w:ilvl="0"><w:startOverride w:val="{override}"/></w:lvlOverride>' if override else ""
    return f'<w:num w:numId="{n}"><w:abstractNumId w:val="{a}"/>{o}</w:num>'
numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}>'
    + "".join(f'<w:abstractNum w:abstractNumId="{a}"><w:multiLevelType w:val="multilevel"/>{x}</w:abstractNum>' for a, x in abstracts.items())
    + "".join(num(n, a, o) for n, (a, o) in nums.items()) + '</w:numbering>')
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
