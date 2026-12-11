/**
 * Canonical XML 1.0 without comments (https://www.w3.org/TR/2001/REC-xml-c14n-20010315),
 * the form XML-DSig digests and signs, for a whole document or one element of
 * it. Written here because the XML-DSig libraries need Node's `crypto`, and the
 * import's own parser decodes HTML entities and drops what canonical form keeps.
 *
 * The parser is strict where it matters to a signature: malformed markup, an
 * undeclared prefix, an entity XML does not predefine, an internal DTD subset
 * (whose entities could expand without bound) and nesting deeper than any
 * signature has throw `XmlRefused`. A signature that can't be canonicalized is
 * never called intact.
 */

/** XML the canonicalizer will not read, with why. */
export class XmlRefused extends Error {}

export interface XmlElement {
  readonly kind: "element";
  /** The qualified name as written, e.g. `mdssi:Value`. */
  readonly name: string;
  /** Attributes in written order, namespace declarations included. */
  readonly attributes: readonly XmlAttribute[];
  readonly children: XmlNode[];
  readonly parent: XmlElement | null;
}

export interface XmlAttribute {
  readonly name: string;
  readonly value: string;
}

export interface XmlText {
  readonly kind: "text";
  readonly value: string;
}

export interface XmlInstruction {
  readonly kind: "pi";
  readonly target: string;
  readonly data: string;
}

export type XmlNode = XmlElement | XmlText | XmlInstruction;

export interface XmlDocument {
  /** Processing instructions before the document element; comments are dropped. */
  readonly before: readonly XmlInstruction[];
  readonly root: XmlElement;
  readonly after: readonly XmlInstruction[];
}

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

/** Far deeper than any signature nests; past it a part is refused rather than run out of stack. */
const MAX_DEPTH = 64;

const PREDEFINED_ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", apos: "'", quot: '"' };

/** `xml` as a document, its byte order mark dropped and line ends normalized as an XML parser does. Throws `XmlRefused`. */
export function parseXml(xml: string): XmlDocument {
  return new Parser(xml.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")).document();
}

/** The canonical form of a whole document. Throws `XmlRefused`. */
export function canonicalXml(xml: string): string {
  const doc = parseXml(xml);
  return (
    doc.before.map((pi) => `${instruction(pi)}\n`).join("") +
    canonicalize(doc.root) +
    doc.after.map((pi) => `\n${instruction(pi)}`).join("")
  );
}

/**
 * The one element under `root` (itself included) whose `Id` is `id`. Two
 * elements claiming it is refused: a reference that could name either is how
 * a signature is wrapped around content it never signed.
 */
export function elementById(root: XmlElement, id: string): XmlElement {
  const found: XmlElement[] = [];
  const visit = (el: XmlElement) => {
    if (el.attributes.some((a) => a.name === "Id" && a.value === id)) found.push(el);
    for (const child of el.children) if (child.kind === "element") visit(child);
  };
  visit(root);
  if (found.length === 0) throw new XmlRefused(`no element has the id "${id}"`);
  if (found.length > 1) throw new XmlRefused(`${found.length} elements claim the id "${id}"`);
  return found[0]!;
}

/**
 * `el` and everything under it in canonical form. When `el` has a parent, it
 * is the apex of a document subset: it carries the namespaces and `xml:`
 * attributes in scope for it, as the specification's document subsets do.
 */
export function canonicalize(el: XmlElement): string {
  const out: string[] = [];
  writeElement(el, new Map([["", ""]]), true, out);
  return out.join("");
}

/** The namespace URI each prefix is bound to at `el`; `""` is the default namespace. */
function namespacesInScope(el: XmlElement): Map<string, string> {
  const chain: XmlElement[] = [];
  for (let at: XmlElement | null = el; at; at = at.parent) chain.unshift(at);
  const scope = new Map<string, string>([["", ""]]);
  for (const node of chain) {
    for (const { name, value } of node.attributes) {
      if (name === "xmlns") scope.set("", value);
      else if (name.startsWith("xmlns:")) scope.set(name.slice(6), value);
    }
  }
  return scope;
}

/** The namespace URI and local name of `name` as `el` reads it; attributes take no default namespace. */
export function expandedName(el: XmlElement, name: string, isAttribute = false): { uri: string; local: string } {
  const colon = name.indexOf(":");
  if (colon < 0) return { uri: isAttribute ? "" : (namespacesInScope(el).get("") ?? ""), local: name };
  const prefix = name.slice(0, colon);
  const uri = prefix === "xml" ? XML_NAMESPACE : namespacesInScope(el).get(prefix);
  if (uri === undefined) throw new XmlRefused(`the prefix "${prefix}" is not declared`);
  return { uri, local: name.slice(colon + 1) };
}

function writeElement(el: XmlElement, rendered: ReadonlyMap<string, string>, isApex: boolean, out: string[]): void {
  const scope = namespacesInScope(el);
  const declarations: [string, string][] = [];
  const nextRendered = new Map(rendered);
  for (const [prefix, uri] of scope) {
    if ((rendered.get(prefix) ?? "") === uri) continue;
    declarations.push([prefix, uri]);
    nextRendered.set(prefix, uri);
  }
  declarations.sort(([a], [b]) => compare(a, b));

  const attributes = el.attributes
    .filter((a) => a.name !== "xmlns" && !a.name.startsWith("xmlns:"))
    .map((a) => ({ ...a, ...expandedName(el, a.name, true) }));
  if (isApex && el.parent) {
    // `xml:` attributes are inherited, so a subset's apex carries those of its ancestors.
    const own = new Set(attributes.filter((a) => a.uri === XML_NAMESPACE).map((a) => a.local));
    for (let at: XmlElement | null = el.parent; at; at = at.parent) {
      for (const a of at.attributes) {
        if (!a.name.startsWith("xml:") || own.has(a.name.slice(4))) continue;
        own.add(a.name.slice(4));
        attributes.push({ ...a, uri: XML_NAMESPACE, local: a.name.slice(4) });
      }
    }
  }
  attributes.sort((a, b) => compare(a.uri, b.uri) || compare(a.local, b.local));

  out.push(`<${el.name}`);
  for (const [prefix, uri] of declarations) out.push(` ${prefix === "" ? "xmlns" : `xmlns:${prefix}`}="${escapeAttribute(uri)}"`);
  for (const a of attributes) out.push(` ${a.name}="${escapeAttribute(a.value)}"`);
  out.push(">");
  for (const child of el.children) {
    if (child.kind === "element") writeElement(child, nextRendered, false, out);
    else if (child.kind === "text") out.push(escapeText(child.value));
    else out.push(instruction(child));
  }
  out.push(`</${el.name}>`);
}

/** Ordinal by UTF-16 code unit, which orders the URIs and names XML-DSig uses as code points do. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const instruction = (pi: XmlInstruction) => (pi.data === "" ? `<?${pi.target}?>` : `<?${pi.target} ${pi.data}?>`);

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");

const escapeAttribute = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");

const NAME = /^[A-Za-z_:À-￿][\w.:\-·À-￿]*/;

class Parser {
  private at = 0;

  constructor(private readonly s: string) {}

  document(): XmlDocument {
    if (this.s.startsWith("<?xml") && /\s/.test(this.s[5] ?? "")) this.skipPast("?>", "XML declaration");
    const before = this.misc(true);
    if (!this.s.startsWith("<", this.at)) throw new XmlRefused("no document element");
    const root = this.element(null, 1);
    const after = this.misc(false);
    if (this.at < this.s.length) throw new XmlRefused("content after the document element");
    return { before, root, after };
  }

  /** Comments, PIs and whitespace outside the document element; a DOCTYPE only before it. */
  private misc(beforeRoot: boolean): XmlInstruction[] {
    const out: XmlInstruction[] = [];
    for (;;) {
      this.skipSpace();
      if (this.s.startsWith("<!--", this.at)) this.comment();
      else if (this.s.startsWith("<?", this.at)) out.push(this.instruction());
      else if (beforeRoot && this.s.startsWith("<!DOCTYPE", this.at)) this.doctype();
      else return out;
    }
  }

  private doctype(): void {
    const end = this.s.indexOf(">", this.at);
    if (end < 0) throw new XmlRefused("unterminated DOCTYPE");
    if (this.s.slice(this.at, end).includes("[")) throw new XmlRefused("a DTD's internal subset is refused");
    this.at = end + 1;
  }

  private comment(): void {
    const end = this.s.indexOf("-->", this.at + 4);
    if (end < 0) throw new XmlRefused("unterminated comment");
    this.at = end + 3;
  }

  private instruction(): XmlInstruction {
    this.at += 2;
    const target = this.name();
    if (target.toLowerCase() === "xml") throw new XmlRefused("an XML declaration where none may be");
    const end = this.s.indexOf("?>", this.at);
    if (end < 0) throw new XmlRefused("unterminated processing instruction");
    const data = this.s.slice(this.at, end).replace(/^\s+/, "");
    this.at = end + 2;
    return { kind: "pi", target, data };
  }

  private element(parent: XmlElement | null, depth: number): XmlElement {
    if (depth > MAX_DEPTH) throw new XmlRefused(`elements nest deeper than ${MAX_DEPTH} levels`);
    this.at += 1;
    const name = this.name();
    const attributes: XmlAttribute[] = [];
    const el: XmlElement = { kind: "element", name, attributes, children: [], parent };
    for (;;) {
      const spaced = this.skipSpace();
      if (this.s.startsWith("/>", this.at)) {
        this.at += 2;
        this.checkNames(el);
        return el;
      }
      if (this.s[this.at] === ">") {
        this.at += 1;
        break;
      }
      if (!spaced) throw new XmlRefused(`malformed start tag <${name}>`);
      const attribute = this.name();
      if (attributes.some((a) => a.name === attribute)) throw new XmlRefused(`<${name}> repeats ${attribute}`);
      this.skipSpace();
      if (this.s[this.at] !== "=") throw new XmlRefused(`${attribute} on <${name}> has no value`);
      this.at += 1;
      this.skipSpace();
      attributes.push({ name: attribute, value: this.attributeValue() });
    }
    this.checkNames(el);
    this.content(el, depth);
    return el;
  }

  /** Every prefix the element and its attributes use is declared, and none is bound to nothing. */
  private checkNames(el: XmlElement): void {
    for (const a of el.attributes) {
      if (a.name.startsWith("xmlns:") && a.value === "") throw new XmlRefused(`${a.name} binds a prefix to nothing`);
    }
    expandedName(el, el.name);
    for (const a of el.attributes) if (a.name !== "xmlns" && !a.name.startsWith("xmlns:")) expandedName(el, a.name, true);
  }

  private content(el: XmlElement, depth: number): void {
    let text = "";
    const flush = () => {
      if (text !== "") el.children.push({ kind: "text", value: text });
      text = "";
    };
    for (;;) {
      if (this.at >= this.s.length) throw new XmlRefused(`<${el.name}> is not closed`);
      const c = this.s[this.at]!;
      if (c === "&") {
        text += this.reference();
      } else if (c !== "<") {
        const next = this.s.indexOf("<", this.at);
        const amp = this.s.indexOf("&", this.at);
        const end = Math.min(next < 0 ? this.s.length : next, amp < 0 ? this.s.length : amp);
        text += this.s.slice(this.at, end);
        this.at = end;
      } else if (this.s.startsWith("</", this.at)) {
        this.at += 2;
        const name = this.name();
        if (name !== el.name) throw new XmlRefused(`<${el.name}> is closed by </${name}>`);
        this.skipSpace();
        if (this.s[this.at] !== ">") throw new XmlRefused(`malformed end tag </${name}>`);
        this.at += 1;
        flush();
        return;
      } else if (this.s.startsWith("<![CDATA[", this.at)) {
        const end = this.s.indexOf("]]>", this.at);
        if (end < 0) throw new XmlRefused("unterminated CDATA section");
        text += this.s.slice(this.at + 9, end);
        this.at = end + 3;
      } else if (this.s.startsWith("<!--", this.at)) {
        this.comment();
      } else if (this.s.startsWith("<?", this.at)) {
        flush();
        el.children.push(this.instruction());
      } else {
        flush();
        el.children.push(this.element(el, depth + 1));
      }
    }
  }

  /** A quoted value, normalized as an attribute of type CDATA: each literal whitespace character is a space. */
  private attributeValue(): string {
    const quote = this.s[this.at];
    if (quote !== '"' && quote !== "'") throw new XmlRefused("an attribute value is not quoted");
    this.at += 1;
    let value = "";
    for (;;) {
      const c = this.s[this.at];
      if (c === undefined) throw new XmlRefused("unterminated attribute value");
      if (c === quote) {
        this.at += 1;
        return value;
      }
      if (c === "<") throw new XmlRefused("< in an attribute value");
      if (c === "&") value += this.reference();
      else {
        value += c === "\t" || c === "\n" || c === "\r" ? " " : c;
        this.at += 1;
      }
    }
  }

  private reference(): string {
    const end = this.s.indexOf(";", this.at);
    if (end < 0) throw new XmlRefused("unterminated reference");
    const body = this.s.slice(this.at + 1, end);
    this.at = end + 1;
    const numeric = /^#(?:x([0-9A-Fa-f]+)|([0-9]+))$/.exec(body);
    if (numeric) {
      const code = numeric[1] !== undefined ? parseInt(numeric[1], 16) : Number(numeric[2]);
      if (!isXmlChar(code)) throw new XmlRefused(`&${body}; is not a character XML allows`);
      return String.fromCodePoint(code);
    }
    const entity = PREDEFINED_ENTITIES[body];
    if (entity === undefined) throw new XmlRefused(`&${body}; is not an entity XML predefines`);
    return entity;
  }

  private name(): string {
    const match = NAME.exec(this.s.slice(this.at, this.at + 1024));
    if (!match) throw new XmlRefused(`a name was expected at ${this.at}`);
    this.at += match[0].length;
    return match[0];
  }

  private skipSpace(): boolean {
    const start = this.at;
    while (this.at < this.s.length && " \t\n\r".includes(this.s[this.at]!)) this.at += 1;
    return this.at > start;
  }

  private skipPast(token: string, what: string): void {
    const end = this.s.indexOf(token, this.at);
    if (end < 0) throw new XmlRefused(`unterminated ${what}`);
    this.at = end + token.length;
  }
}

const isXmlChar = (code: number): boolean =>
  code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
