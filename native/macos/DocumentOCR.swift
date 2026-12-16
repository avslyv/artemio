import AppKit
import ImageIO
import PDFKit
import Vision

enum DocumentOCR {
    private static let imageSize = 2800

    static func read(_ file: String, knowledge: Bool) throws -> String {
        let url = URL(fileURLWithPath: file)
        if url.pathExtension.lowercased() != "pdf" {
            let options = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: imageSize,
            ] as CFDictionary
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil)
            else { throw AudioError.message("OCR could not read this file.") }
            let count = ["tif", "tiff"].contains(url.pathExtension.lowercased()) ? CGImageSourceGetCount(source) : 1
            return try collect(count, knowledge: knowledge) { index in
                guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options)
                else { throw AudioError.message("OCR could not read this file.") }
                return try recognize(image)
            }
        }

        guard let document = PDFDocument(url: url), !document.isLocked
        else { throw AudioError.message("Could not open the PDF. Check that it is readable and unlocked.") }

        return try collect(document.pageCount, knowledge: knowledge) { index in
            guard let page = document.page(at: index)
            else { throw AudioError.message("OCR could not read this file.") }
            let embedded = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !embedded.isEmpty { return embedded }
            let size = CGFloat(imageSize)
            let thumbnail = page.thumbnail(of: CGSize(width: size, height: size), for: .cropBox)
            guard let image = thumbnail.cgImage(forProposedRect: nil, context: nil, hints: nil)
            else { throw AudioError.message("OCR could not read this file.") }
            return try recognize(image)
        }
    }

    private static func collect(_ count: Int, knowledge: Bool, page: (Int) throws -> String) throws -> String {
        var pages: [String] = []
        var length = 0
        for index in 0..<count {
            let text = try autoreleasepool { try page(index) }
            guard !text.isEmpty else { continue }
            length += text.utf16.count + (pages.isEmpty ? 0 : 2)
            if length > (knowledge ? 1_000_000 : 100_000) {
                let message = knowledge
                    ? "Document exceeds 1,000,000 characters. Split the document before importing."
                    : "This document is too long. Import an excerpt of up to 100,000 characters."
                throw AudioError.message(message)
            }
            pages.append(text)
        }
        return pages.joined(separator: "\n\n")
    }

    private static func recognize(_ image: CGImage) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.automaticallyDetectsLanguage = true
        let supported = try request.supportedRecognitionLanguages()
        request.recognitionLanguages = ["ru-RU", "en-US"].filter { supported.contains($0) }
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }
}
