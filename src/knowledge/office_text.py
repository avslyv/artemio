import posixpath
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

MAX_EXPANDED_BYTES = 20 * 1024 * 1024
OOXML = 'http://schemas.openxmlformats.org'
STRICT_OOXML = 'http://purl.oclc.org/ooxml'
ODF = {
    'office': 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
    'table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
    'text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
}


def tag(prefix, name):
    return f'{{{ODF[prefix]}}}{name}'


def local_part(parent, target):
    url = urlsplit(target)
    if url.scheme or url.netloc or not url.path:
        return None
    pathname = unquote(url.path)
    if pathname.startswith('/'):
        return posixpath.normpath(pathname.lstrip('/'))
    return posixpath.normpath(posixpath.join(posixpath.dirname(parent), pathname))


class Archive:
    def __init__(self, file):
        self.file = file
        self.remaining = MAX_EXPANDED_BYTES

    def read(self, name):
        part = self.file.getinfo(name)
        if part.file_size > self.remaining:
            raise ValueError('The expanded document is larger than 20 MB.')
        self.remaining -= part.file_size
        return self.file.read(part)

    def xml(self, name):
        return ET.fromstring(self.read(name))

    def relationships(self, name):
        folder, base = posixpath.split(name)
        rels = self.xml(posixpath.join(folder, '_rels', base + '.rels'))
        return {
            entry.attrib['Id']: entry
            for entry in rels
            if entry.get('TargetMode') != 'External'
        }


def namespace(root):
    return root.tag.partition('}')[0][1:]


def ooxml_namespace(root, component, name):
    if namespace(root).startswith(STRICT_OOXML):
        return f'{STRICT_OOXML}/{component}/{name}'
    return f'{OOXML}/{component}/2006/{name}'


def related_parts(root, query, relations, name):
    id_key = f'{{{ooxml_namespace(root, "officeDocument", "relationships")}}}id'
    for node in root.findall(query, {'main': namespace(root)}):
        relation = relations.get(node.get(id_key))
        if relation is not None:
            part = local_part(name, relation.attrib['Target'])
            if part:
                yield node, part


def word_text(archive):
    root = archive.xml('word/document.xml')
    ns = {'w': namespace(root)}
    for paragraph in root.findall('.//w:p', ns):
        yield ''.join(node.text or '' for node in paragraph.findall('.//w:t', ns))


def cell_text(node, ns):
    # Rich text runs and simple strings share the same visible text nodes.
    return ''.join(child.text or '' for child in node.findall('s:t', ns) + node.findall('s:r/s:t', ns))


def sheet_text(archive):
    name = 'xl/workbook.xml'
    root = archive.xml(name)
    ns = {'s': namespace(root)}
    relations = archive.relationships(name)
    strings = []
    for relation in relations.values():
        if relation.attrib['Type'].endswith('/sharedStrings'):
            path = local_part(name, relation.attrib['Target'])
            if path:
                strings = [cell_text(node, ns) for node in archive.xml(path).findall('s:si', ns)]
            break
    for sheet, part in related_parts(root, 'main:sheets/main:sheet', relations, name):
        yield sheet.attrib['name']
        for row in archive.xml(part).findall('s:sheetData/s:row', ns):
            values = []
            for cell in row.findall('s:c', ns):
                kind = cell.get('t')
                value = cell.findtext('s:v', default='', namespaces=ns)
                if kind == 'inlineStr':
                    inline = cell.find('s:is', ns)
                    value = cell_text(inline, ns) if inline is not None else ''
                elif kind == 's' and value:
                    index = int(value)
                    if not 0 <= index < len(strings):
                        raise ValueError('Could not open this document. Check that it is readable and unlocked.')
                    value = strings[index]
                elif kind == 'b':
                    value = {'0': 'FALSE', '1': 'TRUE'}.get(value, value)
                if not value:
                    formula = cell.findtext('s:f', default='', namespaces=ns)
                    value = f'={formula}' if formula else ''
                if value:
                    address = cell.get('r')
                    values.append(f'{address}: {value}' if address else value)
            if values:
                yield '\t'.join(values)


def slide_text(archive):
    name = 'ppt/presentation.xml'
    root = archive.xml(name)
    drawing_ns = ooxml_namespace(root, 'drawingml', 'main')
    slides = related_parts(root, 'main:sldIdLst/main:sldId', archive.relationships(name), name)
    for number, (_, part) in enumerate(slides, 1):
        for paragraph in archive.xml(part).iter(f'{{{drawing_ns}}}p'):
            text = ''.join(node.text or '' for node in paragraph.iter(f'{{{drawing_ns}}}t'))
            if text.strip():
                yield f'Slide {number}: {text}'


def odf_paragraph(node):
    yield node.text or ''
    for child in node:
        if child.tag == tag('text', 's'):
            yield ' '
        elif child.tag == tag('text', 'tab'):
            yield '\t'
        elif child.tag == tag('text', 'line-break'):
            yield '\n'
        else:
            yield from odf_paragraph(child)
        yield child.tail or ''


def odf_paragraphs(root):
    for node in root.iter():
        if node.tag in (tag('text', 'p'), tag('text', 'h')):
            yield ''.join(odf_paragraph(node))


def odf_text(archive):
    root = archive.xml('content.xml')
    book = root.find('office:body/office:spreadsheet', ODF)
    if book is None:
        yield from odf_paragraphs(root.find('office:body', ODF))
        return
    for sheet in book.findall('table:table', ODF):
        sheet_name = sheet.get(tag('table', 'name'))
        if sheet_name:
            yield sheet_name
        for row in sheet.iter(tag('table', 'table-row')):
            values = []
            for cell in row.findall('table:table-cell', ODF):
                value = ' '.join(text for text in odf_paragraphs(cell) if text.strip())
                if not value:
                    value = next((cell.get(tag('office', name)) for name in (
                        'string-value', 'value', 'date-value', 'time-value', 'boolean-value',
                    ) if tag('office', name) in cell.attrib), '')
                values.append(value)
            if any(values):
                yield '\t'.join(values).rstrip('\t')


class ChapterText(HTMLParser):
    BLOCKS = frozenset({'p', 'div', 'br', 'li', 'blockquote', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'})
    HIDDEN = frozenset({'head', 'script', 'style'})

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = set()

    def handle_starttag(self, name, _attrs):
        if name in self.HIDDEN:
            self.hidden.add(name)
        if name in self.BLOCKS:
            self.parts.append('\n')

    def handle_endtag(self, name):
        self.hidden.discard(name)
        if name in self.BLOCKS:
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data.replace('\r', ' ').replace('\n', ' '))


def epub_text(archive):
    container = archive.xml('META-INF/container.xml')
    path = container.find('./{*}rootfiles/{*}rootfile').attrib['full-path']
    package = archive.xml(path)
    manifest = {
        item.attrib['id']: local_part(path, item.attrib['href'])
        for item in package.findall('./{*}manifest/{*}item')
        if item.get('media-type') == 'application/xhtml+xml'
    }
    for item in package.findall('./{*}spine/{*}itemref'):
        chapter = manifest.get(item.attrib['idref'])
        if not chapter:
            continue
        data = archive.read(chapter)
        encoding = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
        parser = ChapterText()
        parser.feed(data.decode(encoding))
        parser.close()
        yield '\n'.join(line.strip() for line in ''.join(parser.parts).splitlines() if line.strip())


PARSERS = {
    **dict.fromkeys(('docx', 'docm', 'dotx', 'dotm'), word_text),
    **dict.fromkeys(('xlsx', 'xlsm', 'xltx', 'xltm'), sheet_text),
    **dict.fromkeys(('pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm'), slide_text),
    **dict.fromkeys(('odt', 'ods', 'odp', 'ott', 'ots', 'otp'), odf_text),
    'epub': epub_text,
}


def office_text(file):
    try:
        with zipfile.ZipFile(file) as document:
            yield from PARSERS[file.suffix.lower()[1:]](Archive(document))
    except (AttributeError, KeyError, NotImplementedError, RuntimeError, UnicodeError, ET.ParseError, zipfile.BadZipFile) as error:
        raise ValueError('Could not open this document. Check that it is readable and unlocked.') from error
