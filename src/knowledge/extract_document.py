import json
import pathlib
import subprocess
import sys

from office_text import PARSERS, office_text

IMAGE_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff', '.webp'}
MAX_BYTES = 20 * 1024 * 1024


def run_ocr_tool(command, setup_message, raster=None):
    try:
        result = subprocess.run(command, input=raster, capture_output=True, check=True, timeout=30)
    except FileNotFoundError as error:
        raise ValueError(setup_message) from error
    except subprocess.TimeoutExpired as error:
        raise ValueError('Document OCR timed out. Split the document and try again.') from error
    except subprocess.CalledProcessError as error:
        if command[0] == 'tesseract' and b'Error opening data file' in error.stderr:
            raise ValueError(setup_message) from error
        raise ValueError('OCR could not read this file.') from error
    return result


def recognize(file, raster=None):
    setup_message = 'Install Tesseract with English and Russian language data to recognize scans.'
    result = run_ocr_tool(
        ['tesseract', file, 'stdout', '-l', 'eng+rus'],
        setup_message, raster,
    )
    if b'Failed loading language' in result.stderr:
        raise ValueError(setup_message)
    return result.stdout.decode('utf-8').strip()


def pdf_pages(file):
    from pypdf import PdfReader

    document = PdfReader(file)
    if document.is_encrypted and not document.decrypt(''):
        raise ValueError('Could not open the PDF. Check that it is readable and unlocked.')
    for number, page in enumerate(document.pages, start=1):
        embedded = (page.extract_text() or '').strip()
        if embedded:
            yield embedded
            continue
        raster = run_ocr_tool(
            ['pdftoppm', '-f', str(number), '-l', str(number), '-scale-to', '2800', '-gray', str(file)],
            'Install Poppler (pdftoppm) to recognize scanned PDFs.',
        )
        yield recognize('stdin', raster.stdout)


def read_document(file, knowledge):
    if file.stat().st_size > MAX_BYTES:
        raise ValueError('Select a file under 20 MB.')
    suffix = file.suffix.lower()
    separator = '\n\n'
    if suffix == '.pdf':
        parts = pdf_pages(file)
    elif suffix[1:] in PARSERS:
        parts = office_text(file)
        separator = '\n'
    elif suffix in IMAGE_EXTENSIONS:
        parts = [recognize(str(file))]
    else:
        parts = [file.read_text(encoding='utf-8-sig')]
    limit = 1_000_000 if knowledge else 100_000
    pages = []
    length = 0
    for part in parts:
        part = part.strip()
        if not part:
            continue
        length += len(part.encode('utf-16le')) // 2 + (len(separator) if pages else 0)
        if length > limit:
            if knowledge:
                raise ValueError('Document exceeds 1,000,000 characters. Split the document before importing.')
            raise ValueError('This document is too long. Import an excerpt of up to 100,000 characters.')
        pages.append(part)
    if not pages:
        raise ValueError('No readable text found.')
    return separator.join(pages)


if __name__ == '__main__':
    file = pathlib.Path(sys.argv[1]).absolute()
    text = read_document(file, '--knowledge' in sys.argv[2:])
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps({'name': file.name, 'text': text}, ensure_ascii=False))
