import zipfile,os
W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
def p(t,sect='',ppr='',run=''): return f'<w:p><w:pPr>{ppr}<w:spacing w:before="0" w:after="0" w:line="400" w:lineRule="exact"/>{sect}</w:pPr>{run}<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">{t}</w:t></w:r></w:p>'
# content 468 x 200pt: ten exact 20pt lines
PG='<w:pgSz w:w="12240" w:h="6880"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>'
def sect(cols,typ='continuous'): return f'<w:sectPr><w:type w:val="{typ}"/>{PG}{cols}</w:sectPr>'
NOW='<w:widowControl w:val="0"/>'
L=lambda n,pre='a',ppr=NOW:''.join(p(f'{pre}{i}',ppr=ppr) for i in range(n))
one='<w:cols w:space="720"/>'
two='<w:cols w:num="2" w:space="720"/>'
br='<w:r><w:br w:type="page"/></w:r>'
def cell(t,w): return f'<w:tc><w:tcPr><w:tcW w:w="{w}" w:type="dxa"/></w:tcPr>{p(t,ppr=NOW)}</w:tc>'
def tbl(w): return f'<w:tbl><w:tblPr><w:tblW w:w="{2*w}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="{w}"/><w:gridCol w:w="{w}"/></w:tblGrid><w:tr>{cell("t1",w)}{cell("t2",w)}</w:tr></w:tbl>'
long=lambda k,n:' '.join([k]+['wwwww']*n)
C={
 'nospace':L(12)+sect('<w:cols w:num="2"/>'),
 'n10':L(101)+sect('<w:cols w:num="10" w:space="720"/>'),
 'n12':L(121)+sect('<w:cols w:num="12" w:space="720"/>'),
 'n12gap0':L(121)+sect('<w:cols w:num="12" w:space="0"/>'),
 'n45gap0':L(121)+sect('<w:cols w:num="45" w:space="0"/>'),
 'n50':L(60)+sect('<w:cols w:num="50" w:space="0"/>'),
 'gapbig':L(24)+sect('<w:cols w:num="2" w:space="9000"/>'),
 'gaphuge':L(24)+sect('<w:cols w:num="3" w:space="7200"/>'),
 'unequal':L(10)+p(long('b',30),ppr=NOW)+sect('<w:cols w:num="2" w:space="0" w:equalWidth="0"><w:col w:w="5760" w:space="360"/><w:col w:w="3240"/></w:cols>'),
 'unsplit':L(9)+p(long('b',30),ppr=NOW)+sect('<w:cols w:num="2" w:space="0" w:equalWidth="0"><w:col w:w="5760" w:space="360"/><w:col w:w="3240"/></w:cols>'),
 'mismatch':L(24)+sect('<w:cols w:num="3" w:equalWidth="0"><w:col w:w="5760" w:space="360"/><w:col w:w="3240"/></w:cols>'),
 'pagebreak':L(12)+p('b',ppr=NOW,run=br)+p('c',ppr=NOW)+sect(two),
 'pbbefore':L(3)+p('b',ppr='<w:pageBreakBefore/>'+NOW)+p('c',ppr=NOW)+sect(two),
 'widow':L(9)+p(long('b',14))+p('c')+sect(two),
 'widowoff':L(9)+p(long('b',14),ppr=NOW)+p('c',ppr=NOW)+sect(two),
 'widowend':L(7)+p(long('b',14))+p('c')+sect(two),
 'table':L(9)+tbl(2160)+p('z',ppr=NOW)+sect(two),
 'tablewide':L(10)+tbl(4320)+p('z',ppr=NOW)+sect(two),
 'title':p('T',sect(one),NOW)+L(21)+sect(two),
 'keepnext':L(9)+p('b',ppr='<w:keepNext/>'+NOW)+p('c',ppr=NOW)+sect(two),
}
d=os.path.dirname(os.path.abspath(__file__))+'/c'; os.makedirs(d,exist_ok=True)
for n,b in C.items():
  with zipfile.ZipFile(f'{d}/{n}.docx','w') as z:
    z.writestr('[Content_Types].xml','<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>')
    z.writestr('_rels/.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/_rels/document.xml.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>')
    z.writestr('word/settings.xml',f'<?xml version="1.0"?><w:settings {W}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>')
    z.writestr('word/document.xml',f'<?xml version="1.0"?><w:document {W}><w:body>{b}</w:body></w:document>')
