import Foundation

enum AudioError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case let .message(detail): return detail
        }
    }
}

private let writes = NSLock()

func emit(_ fields: [String: Any]) {
    guard var line = try? JSONSerialization.data(withJSONObject: fields) else { return }
    line.append(0x0A)
    writes.withLock {
        FileHandle.standardOutput.write(line)
    }
}

// Earlier clients supply several switches at once. Declaration order is the
// precedence of the top-level operations, independent of argument order.
struct CaptureOptions {
    enum Operation: String, CaseIterable {
        case document = "--read-document"
        case shortcuts = "--move-shortcuts"
        case fixture = "--test-wav"
        case devices = "--devices"
        case browsers = "--microphone-browsers"
        case sources = "--sources"
        case codex = "--codex-instances"
        case claude = "--claude-instances"
        case playback = "--play-answers"
        case meter = "--meter"
        case listen = "--listen"
    }

    private let arguments: [String]
    let operation: Operation

    init(_ arguments: [String]) {
        self.arguments = arguments
        operation = Operation.allCases.first { arguments.contains($0.rawValue) } ?? .listen
    }

    func following(_ flag: String) -> ArraySlice<String> {
        arguments.drop(while: { $0 != flag }).dropFirst()
    }

    subscript(_ flag: String) -> String { following(flag).first ?? "" }
    var value: String { self[operation.rawValue] }
    var pid: Int32? { Int32(self["--pid"]) }
    var computerOnly: Bool { arguments.contains("--computer-only") }
    var echoReference: Bool { arguments.contains("--echo-reference") }
    var knowledge: Bool { arguments.contains("--knowledge") }
}

enum CaptureCommand: Equatable {
    case flush(String)
    case speak(Substring)
    case stopSpeaking
    case microphone(Data)

    init?(_ line: String, browserAudio: Bool) {
        if line == "stop-speaking" { self = .stopSpeaking; return }
        guard let separator = line.firstIndex(of: ":") else { return nil }
        let payload = line[line.index(after: separator)...]
        switch line[..<separator] {
        case "speak": self = .speak(payload)
        case "flush": self = .flush(String(payload))
        case "mic-pcm" where browserAudio:
            guard let bytes = Data(base64Encoded: String(payload)) else { return nil }
            self = .microphone(bytes)
        default: return nil
        }
    }
}
