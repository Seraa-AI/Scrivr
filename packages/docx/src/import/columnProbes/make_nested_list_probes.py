import zipfile,os
exec(open(os.path.dirname(os.path.abspath(__file__))+'/make_probes.py').read().split('d=os.path')[0])
def li(l,t): return f'<w:p><w:pPr><w:numPr><w:ilvl w:val="{l}"/><w:numId w:val="1"/></w:numPr><w:spacing w:before="0" w:after="0" w:line="400" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">{t}</w:t></w:r></w:p>'
num=f'<?xml version="1.0"?><w:numbering {W}><w:abstractNum w:abstractNumId="0">'+''.join(f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="-"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{720*(i+1)}" w:hanging="360"/></w:pPr></w:lvl>' for i in range(3))+'</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>'
d=os.path.dirname(os.path.abspath(__file__))+'/c'
R='http://schemas.openxmlformats.org/officeDocument/2006/relationships'; CT='application/vnd.openxmlformats-officedocument.wordprocessingml.'
for c in (3,4,5,7):
  b=li(0,'k one two')+li(1,'l one two')+li(2,'m one two')+p('z one two',ppr=NOW)+sect(f'<w:cols w:num="{c}" w:space="540"/>')
  with zipfile.ZipFile(f'{d}/nest{c}.docx','w') as z:
    z.writestr('[Content_Types].xml',f'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="{CT}document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="{CT}numbering+xml"/></Types>')
    z.writestr('_rels/.rels',f'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/_rels/document.xml.rels',f'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}/numbering" Target="numbering.xml"/></Relationships>')
    z.writestr('word/numbering.xml',num)
    z.writestr('word/document.xml',f'<?xml version="1.0"?><w:document {W}><w:body>{b}</w:body></w:document>')
