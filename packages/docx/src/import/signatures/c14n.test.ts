/**
 * Canonical XML 1.0, without comments, against the examples in its
 * specification (https://www.w3.org/TR/2001/REC-xml-c14n-20010315 §3).
 *
 * Scrivr refuses a document with an internal DTD subset, since a DTD can
 * declare entities that expand without bound, and no signature Office writes
 * has one. So §3.5 (entity references) is not run, and §3.3 and §3.4 are run
 * without their DTDs: §3.3 then has no defaulted `attr="default"`, and in §3.4
 * `normNames` is normalized as the CDATA it is without its declaration, and
 * `normId` is left out, as the specification allows.
 */
import { describe, expect, it } from "vitest";
import { XmlRefused, canonicalize, elementById, parseXml } from "./c14n";

/** The element whose `Id` is `id`, canonical, found as a signature's reference finds it. */
const canonicalElement = (xml: string, id: string) => canonicalize(elementById(parseXml(xml), id));

/** The document element of `xml`, canonical. */
const canonicalXml = (xml: string) => canonicalize(parseXml(xml));

describe("Canonical XML 1.0, the specification's examples", () => {
  it("§3.1 drops the declaration, the DTD, comments, and what is outside the document element", () => {
    const input =
      `<?xml version="1.0"?>\n\n` +
      `<?xml-stylesheet   href="doc.xsl"\n   type="text/xsl"   ?>\n\n` +
      `<!DOCTYPE doc SYSTEM "doc.dtd">\n\n` +
      `<doc>Hello, world!<!-- Comment 1 --></doc>\n\n` +
      `<?pi-without-data     ?>\n\n` +
      `<!-- Comment 2 -->\n\n` +
      `<!-- Comment 3 -->`;

    expect(canonicalXml(input)).toBe(`<doc>Hello, world!</doc>`);
  });

  it("§3.2 keeps all whitespace in content", () => {
    const input =
      `<doc>\n` +
      `   <clean>   </clean>\n` +
      `   <dirty>   A   B   </dirty>\n` +
      `   <mixed>\n` +
      `      A\n` +
      `      <clean>   </clean>\n` +
      `      B\n` +
      `      <dirty>   A   B   </dirty>\n` +
      `      C\n` +
      `   </mixed>\n` +
      `</doc>`;

    expect(canonicalXml(input)).toBe(input);
  });

  it("§3.3 writes start and end tags, sorting namespaces and attributes and dropping superfluous declarations", () => {
    const input =
      `<doc>\n` +
      `   <e1   />\n` +
      `   <e2   ></e2>\n` +
      `   <e3    name = "elem3"   id="elem3"    />\n` +
      `   <e4    name="elem4"   id="elem4"    ></e4>\n` +
      `   <e5 a:attr="out" b:attr="sorted" attr2="all" attr="I'm"\n` +
      `       xmlns:b="http://www.ietf.org" \n` +
      `       xmlns:a="http://www.w3.org"\n` +
      `       xmlns="http://example.org"/>\n` +
      `   <e6 xmlns="" xmlns:a="http://www.w3.org">\n` +
      `       <e7 xmlns="http://www.ietf.org">\n` +
      `           <e8 xmlns="" xmlns:a="http://www.w3.org">\n` +
      `               <e9 xmlns="" xmlns:a="http://www.ietf.org"/>\n` +
      `           </e8>\n` +
      `       </e7>\n` +
      `   </e6>\n` +
      `</doc>`;

    expect(canonicalXml(input)).toBe(
      `<doc>\n` +
        `   <e1></e1>\n` +
        `   <e2></e2>\n` +
        `   <e3 id="elem3" name="elem3"></e3>\n` +
        `   <e4 id="elem4" name="elem4"></e4>\n` +
        `   <e5 xmlns="http://example.org" xmlns:a="http://www.w3.org" xmlns:b="http://www.ietf.org" attr="I'm" attr2="all" b:attr="sorted" a:attr="out"></e5>\n` +
        `   <e6 xmlns:a="http://www.w3.org">\n` +
        `       <e7 xmlns="http://www.ietf.org">\n` +
        `           <e8 xmlns="">\n` +
        `               <e9 xmlns:a="http://www.ietf.org"></e9>\n` +
        `           </e8>\n` +
        `       </e7>\n` +
        `   </e6>\n` +
        `</doc>`,
    );
  });

  it("§3.4 replaces character references and CDATA, and escapes what must be escaped", () => {
    const input =
      `<doc>\n` +
      `   <text>First line&#x0d;&#10;Second line</text>\n` +
      `   <value>&#x32;</value>\n` +
      `   <compute><![CDATA[value>"0" && value<"10" ?"valid":"error"]]></compute>\n` +
      `   <compute expr='value>"0" &amp;&amp; value&lt;"10" ?"valid":"error"'>valid</compute>\n` +
      `   <norm attr=' &apos;   &#x20;&#13;&#xa;&#9;   &apos; '/>\n` +
      `   <normNames attr='   A   &#x20;&#13;&#xa;&#9;   B   '/>\n` +
      `</doc>`;

    expect(canonicalXml(input)).toBe(
      `<doc>\n` +
        `   <text>First line&#xD;\nSecond line</text>\n` +
        `   <value>2</value>\n` +
        `   <compute>value&gt;"0" &amp;&amp; value&lt;"10" ?"valid":"error"</compute>\n` +
        `   <compute expr="value>&quot;0&quot; &amp;&amp; value&lt;&quot;10&quot; ?&quot;valid&quot;:&quot;error&quot;">valid</compute>\n` +
        `   <norm attr=" '    &#xD;&#xA;&#x9;   ' "></norm>\n` +
        `   <normNames attr="   A    &#xD;&#xA;&#x9;   B   "></normNames>\n` +
        `</doc>`,
    );
  });

  it("§3.6 writes characters as themselves, not as references", () => {
    expect(canonicalXml(`<?xml version="1.0" encoding="ISO-8859-1"?>\n<doc>&#169;</doc>`)).toBe(`<doc>©</doc>`);
  });
});

describe("Canonical XML 1.0, beyond the examples", () => {
  it("normalizes line breaks in content and attributes, as an XML parser does", () => {
    expect(canonicalXml(`<doc a="x\r\ny">one\r\ntwo\rthree</doc>`)).toBe(`<doc a="x y">one\ntwo\nthree</doc>`);
  });

  it("refuses an internal DTD subset, whose entities could expand without bound", () => {
    expect(() => canonicalXml(`<!DOCTYPE doc [<!ENTITY a "aaaa">]><doc>&a;</doc>`)).toThrow(/DTD/);
  });

  it("refuses an entity it does not know, rather than dropping it", () => {
    for (const name of ["nbsp", "constructor", "toString", "__proto__"]) {
      expect(() => canonicalXml(`<doc>&${name};</doc>`)).toThrow(name);
    }
  });

  it("refuses nesting deeper than any signature has, rather than running out of stack", () => {
    expect(() => canonicalXml(`${"<a>".repeat(10000)}${"</a>".repeat(10000)}`)).toThrow(XmlRefused);
  });

  it("keeps an instruction inside the element, in canonical form", () => {
    expect(canonicalXml(`<doc><?a   b c?><?d  ?></doc>`)).toBe(`<doc><?a b c?><?d?></doc>`);
  });

  it("writes no declaration of the xml prefix, which is bound without one, and refuses binding it to anything else", () => {
    expect(canonicalXml(`<doc xmlns:xml="http://www.w3.org/XML/1998/namespace" xml:lang="en"/>`)).toBe(`<doc xml:lang="en"></doc>`);
    expect(() => canonicalXml(`<doc xmlns:xml="urn:x"/>`)).toThrow(/xml/);
  });

  it("drops a byte order mark", () => {
    expect(canonicalXml(`\uFEFF<doc/>`)).toBe(`<doc></doc>`);
  });

  it.each([
    ["content after the document element", `<doc/><doc/>`],
    ["< in an attribute value", `<doc a="<"/>`],
    ["a reference to a character XML does not allow", `<doc>&#0;</doc>`],
    ["a prefix bound to nothing", `<doc xmlns:a=""/>`],
    ["attributes with no space between them", `<doc a="1"b="2"/>`],
    ["a declaration written twice", `<doc xmlns:a="urn:a" xmlns:a="urn:b"/>`],
  ])("refuses %s", (_, xml) => {
    expect(() => canonicalXml(xml)).toThrow(XmlRefused);
  });

  it("refuses malformed markup", () => {
    expect(() => canonicalXml(`<doc><a></doc>`)).toThrow();
    expect(() => canonicalXml(`<doc a="1" a="2"/>`)).toThrow();
    expect(() => canonicalXml(`<p:doc/>`)).toThrow(/p/);
  });
});

describe("one element of a document, as a signature reference names it", () => {
  it("carries the namespaces in scope onto the element, and leaves out those of other branches", () => {
    const input =
      `<Signature xmlns="urn:dsig" xmlns:x="urn:x"><Other xmlns:o="urn:o"/>` +
      `<Object Id="obj"><a:Inner xmlns:a="urn:a">text</a:Inner></Object></Signature>`;

    expect(canonicalElement(input, "obj")).toBe(
      `<Object xmlns="urn:dsig" xmlns:x="urn:x" Id="obj"><a:Inner xmlns:a="urn:a">text</a:Inner></Object>`,
    );
  });

  it("carries xml: attributes in scope onto the element", () => {
    const input = `<root xml:lang="en" xml:space="preserve"><mid xml:lang="fr"><Object Id="obj"/></mid></root>`;

    expect(canonicalElement(input, "obj")).toBe(`<Object Id="obj" xml:lang="fr" xml:space="preserve"></Object>`);
  });

  it("writes no empty default namespace on an element no default namespace is in scope for", () => {
    expect(canonicalElement(`<root><Object xmlns="" Id="obj"/></root>`, "obj")).toBe(`<Object Id="obj"></Object>`);
  });

  it("refuses an id two elements claim, so a reference can't be pointed at the wrong one", () => {
    expect(() => canonicalElement(`<root><a Id="obj"/><b Id="obj"/></root>`, "obj")).toThrow(/obj/);
  });

  it("refuses an id no element has", () => {
    expect(() => canonicalElement(`<root/>`, "obj")).toThrow(/obj/);
  });
});
