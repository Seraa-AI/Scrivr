import sys, zipfile
out = sys.argv[1]
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

def lvl(ilvl, fmt="decimal", text=None, start=1, restart=None, legal=False):
    s = f'<w:lvl w:ilvl="{ilvl}">'
    if start is not None: s += f'<w:start w:val="{start}"/>'
    s += f'<w:numFmt w:val="{fmt}"/>'
    if restart is not None: s += f'<w:lvlRestart w:val="{restart}"/>'
    if legal: s += '<w:isLgl/>'
    s += f'<w:lvlText w:val="{text or "%" + str(ilvl+1) + "."}"/><w:lvlJc w:val="left"/>'
    s += f'<w:pPr><w:ind w:left="{720*(ilvl+1)}" w:hanging="360"/></w:pPr></w:lvl>'
    return s

def legal3(restart2=None, start0=1, start1=1):
    return (lvl(0, text="%1.", start=start0) + lvl(1, text="%1.%2.", start=start1)
            + lvl(2, text="%1.%2.%3.", restart=restart2))

abstracts = {
    10: lvl(0, text="%1."),                      # P1: two nums share it
    21: legal3(restart2=1),                      # P2a: lvlRestart 1 on level 2: restarts after ilvl 0 only
    22: legal3(restart2=2),                      # P2b: lvlRestart 2 on level 2: Word draws no number there
    23: legal3(restart2=0),                      # P2c: lvlRestart 0: level 2 never restarts
    30: lvl(0, text="%1.", start=None),          # P3: no w:start: Word starts at 0
    40: legal3(start0=5, start1=3),              # P4: a level not counted yet shows its start, and counts at it
    50: legal3(),                                # P5: a hidden counter counts and draws nothing
}
nums = {11: 10, 12: 10, 21: 21, 22: 22, 23: 23, 30: 30, 40: 40, 50: 50}

def p(text, num=None, ilvl=0, hidden=False):
    ppr = ""
    if num is not None:
        ppr += f'<w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num}"/></w:numPr>'
    if hidden:
        ppr += '<w:rPr><w:vanish/></w:rPr>'
    run = f'<w:r><w:t xml:space="preserve">{text}</w:t></w:r>' if text else ""
    return f'<w:p><w:pPr>{ppr}</w:pPr>{run}</w:p>'

body = [p("PROBE-START")]
body += [p("P1-a", 11), p("P1-b", 11), p("P1-c", 12), p("P1-d", 12), p("P1-e", 11)]
for n in (21, 22, 23):
    tag = {21: "P2a", 22: "P2b", 23: "P2c"}[n]
    body += [p("sep " + tag)]
    seq = [0, 1, 2, 2, 1, 2, 0, 2, 0, 1, 2]
    body += [p(f"{tag}-{i}-L{l}", n, l) for i, l in enumerate(seq)]
body += [p("sep P3"), p("P3-a", 30), p("P3-b", 30)]
body += [p("sep P4"), p("P4-a", 40, 1), p("P4-b", 40, 1), p("P4-c", 40, 2), p("P4-d", 40, 0), p("P4-e", 40, 1)]
body += [p("sep P5"), p("P5-head", 50, 0), p("", 50, 0, hidden=True), p("P5-a", 50, 1), p("P5-b", 50, 1)]
body += [p("PROBE-END")]

doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{"".join(body)}<w:sectPr/></w:body></w:document>'
numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {W}>'
    + "".join(f'<w:abstractNum w:abstractNumId="{a}"><w:multiLevelType w:val="multilevel"/>{x}</w:abstractNum>' for a, x in abstracts.items())
    + "".join(f'<w:num w:numId="{n}"><w:abstractNumId w:val="{a}"/></w:num>' for n, a in nums.items())
    + '</w:numbering>')
ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      '<Default Extension="xml" ContentType="application/xml"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
docrels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
           '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", ct); z.writestr("_rels/.rels", rels)
    z.writestr("word/document.xml", doc); z.writestr("word/_rels/document.xml.rels", docrels)
    z.writestr("word/numbering.xml", numbering)
