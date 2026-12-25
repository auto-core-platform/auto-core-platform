"""Factur-X hybrid packaging and checks for the PDF worker (AUT-4298, ADR-0054 section 6).

    package_hybrid.py pack <source.pdf> <factur-x.xml> <output.pdf>
    package_hybrid.py verify <hybrid.pdf>

`pack` adds the XML to a native Typst PDF/A-3b and runs the same checks as `verify` on the saved
file. Both print one JSON object with the SHA-256 of the XML read back out of the PDF. A failed
check prints its rule ID and exits with status 2. No document content is ever printed.

These checks are the production checks of the JVM-free worker. They do not certify full PDF/A
conformance; veraPDF does that in CI and release qualification.
"""

import hashlib
import json
import sys

import pikepdf
from lxml import etree

XML_NAME = "factur-x.xml"
# The sRGB v4.2 profile that Typst embeds, pinned like the asset in src/pdf-typst/assets/icc.
ICC_SHA256 = "c56e1685d888f5edb92fe07f2750f387f8fe8e91b32ff8fb0b56bfbbb9458353"

RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
PDFA_ID = "http://www.aiim.org/pdfa/ns/id/"
EXTENSION = "http://www.aiim.org/pdfa/ns/extension/"
SCHEMA = "http://www.aiim.org/pdfa/ns/schema#"
PROPERTY = "http://www.aiim.org/pdfa/ns/property#"
FX = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"

# A credit note (381) is an INVOICE here too: Factur-X names the document family.
FX_VALUES = {
    "DocumentType": "INVOICE",
    "DocumentFileName": XML_NAME,
    "Version": "1.0",
    "ConformanceLevel": "EN 16931",
}
FX_DESCRIPTIONS = {
    "DocumentType": "INVOICE",
    "DocumentFileName": "Name of the embedded XML invoice file",
    "Version": "Version of the Factur-X data",
    "ConformanceLevel": "Conformance level of the Factur-X data",
}


class CheckFailed(Exception):
    def __init__(self, rule):
        super().__init__(rule)
        self.rule = rule


def require(condition, rule):
    if not condition:
        raise CheckFailed(rule)


def element(parent, namespace, name, text=None):
    child = etree.SubElement(parent, "{%s}%s" % (namespace, name))
    if text is not None:
        child.text = text
    return child


def resource(parent, namespace, name):
    child = element(parent, namespace, name)
    child.set("{%s}parseType" % RDF, "Resource")
    return child


def add_facturx_metadata(packet):
    """Keeps Typst's XMP and adds the Factur-X values and their PDF/A extension schema."""
    root = etree.fromstring(packet, etree.XMLParser(resolve_entities=False, no_network=True))
    bag = root.find(".//{%s}schemas/{%s}Bag" % (EXTENSION, RDF))
    rdf = root.find(".//{%s}RDF" % RDF)
    require(bag is not None and rdf is not None, "XMP_SOURCE")

    schema = resource(bag, RDF, "li")
    element(schema, SCHEMA, "schema", "Factur-X PDFA Extension Schema")
    element(schema, SCHEMA, "namespaceURI", FX)
    element(schema, SCHEMA, "prefix", "fx")
    properties = element(element(schema, SCHEMA, "property"), RDF, "Seq")
    for name, description in FX_DESCRIPTIONS.items():
        item = resource(properties, RDF, "li")
        element(item, PROPERTY, "name", name)
        element(item, PROPERTY, "valueType", "Text")
        element(item, PROPERTY, "category", "external")
        element(item, PROPERTY, "description", description)

    values = etree.SubElement(rdf, "{%s}Description" % RDF, nsmap={"fx": FX})
    values.set("{%s}about" % RDF, "")
    for name, value in FX_VALUES.items():
        element(values, FX, name, value)

    body = etree.tostring(root, encoding="utf-8")
    return b'<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>' + body + b'<?xpacket end="r"?>'


def pack(source, xml_path, output):
    with open(xml_path, "rb") as handle:
        xml = handle.read()
    with pikepdf.open(source) as pdf:
        require("/Metadata" in pdf.Root, "XMP_SOURCE")
        require(len(pdf.attachments) == 0 and "/AF" not in pdf.Root, "SOURCE_HAS_ATTACHMENT")
        # The source document's own date keeps the packaged file free of the current clock.
        created = str(pdf.docinfo.get("/ModDate", ""))
        spec = pikepdf.AttachedFileSpec(
            pdf,
            xml,
            filename=XML_NAME,
            mime_type="text/xml",
            description="Factur-X",
            relationship=pikepdf.Name.Alternative,
            mod_date=created,
            creation_date=created,
        )
        pdf.attachments[XML_NAME] = spec
        pdf.Root.AF = pikepdf.Array([spec.obj])
        metadata = add_facturx_metadata(pdf.Root.Metadata.read_bytes())
        pdf.Root.Metadata = pdf.make_stream(
            metadata, Type=pikepdf.Name.Metadata, Subtype=pikepdf.Name.XML
        )
        pdf.save(output, min_version="1.7", fix_metadata_version=False, deterministic_id=True)


def check_output_intent(pdf):
    intents = pdf.Root.get("/OutputIntents")
    require(intents is not None and len(intents) == 1, "OUTPUT_INTENT")
    intent = intents[0]
    require(intent.get("/S") == pikepdf.Name.GTS_PDFA1, "OUTPUT_INTENT")
    profile = intent.get("/DestOutputProfile")
    require(profile is not None and profile.get("/N") == 3, "OUTPUT_INTENT")
    require(hashlib.sha256(profile.read_bytes()).hexdigest() == ICC_SHA256, "OUTPUT_INTENT")


def check_metadata(pdf):
    require("/Metadata" in pdf.Root, "XMP_MISSING")
    root = etree.fromstring(
        pdf.Root.Metadata.read_bytes(),
        etree.XMLParser(resolve_entities=False, no_network=True),
    )

    def values(namespace, name):
        """A property as element or as attribute of an rdf:Description."""
        tag = "{%s}%s" % (namespace, name)
        found = [node.text for node in root.iter(tag)]
        for node in root.iter("{%s}Description" % RDF):
            if node.get(tag) is not None:
                found.append(node.get(tag))
        return found

    require(values(PDFA_ID, "part") == ["3"], "PDFA_ID")
    require(values(PDFA_ID, "conformance") == ["B"], "PDFA_ID")
    for name, expected in FX_VALUES.items():
        require(values(FX, name) == [expected], "FACTURX_XMP")
    require(FX in [node.text for node in root.iter("{%s}namespaceURI" % SCHEMA)], "FACTURX_XMP")


def embedded_xml(pdf):
    """The sole attachment, proven to be the one the document's AF array points to."""
    require(list(pdf.attachments) == [XML_NAME], "ATTACHMENT_SET")
    spec = pdf.attachments[XML_NAME]
    associated = pdf.Root.get("/AF")
    require(associated is not None and len(associated) == 1, "AF_IDENTITY")
    require(associated[0].objgen == spec.obj.objgen, "AF_IDENTITY")
    require(spec.obj.get("/AFRelationship") == pikepdf.Name.Alternative, "AF_RELATIONSHIP")
    require(str(spec.obj.get("/UF", "")) == XML_NAME, "ATTACHMENT_SET")
    return spec.get_file().read_bytes()


def verify(path):
    with pikepdf.open(path) as pdf:
        check_output_intent(pdf)
        check_metadata(pdf)
        return hashlib.sha256(embedded_xml(pdf)).hexdigest()


def main(arguments):
    try:
        if len(arguments) == 4 and arguments[0] == "pack":
            pack(*arguments[1:])
            print(json.dumps({"xmlSha256": verify(arguments[3])}))
        elif len(arguments) == 2 and arguments[0] == "verify":
            print(json.dumps({"xmlSha256": verify(arguments[1])}))
        else:
            print("usage: pack <source> <xml> <output> | verify <hybrid>", file=sys.stderr)
            return 64
    except CheckFailed as failed:
        print(json.dumps({"rule": failed.rule}))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
