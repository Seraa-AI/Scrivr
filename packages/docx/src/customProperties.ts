/**
 * Where a `.docx` keeps its document id: a custom document property, which
 * desktop Word keeps through editing and saving. Shared by the export that
 * writes it, the import that reads it, and a host's own `onFinalize`
 * packager, which writes it the same way.
 */

/** The custom property's name, as Word lists it under File > Properties. */
export const DOCUMENT_ID_PROPERTY = "ScrivrDocumentId";

/** The custom properties part, its content type, and the relationship the package points to it with. */
export const CUSTOM_PROPERTIES_PART = {
  path: "docProps/custom.xml",
  contentType: "application/vnd.openxmlformats-officedocument.custom-properties+xml",
  relationshipType: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties",
} as const;
