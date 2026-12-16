import AppKit
import AVFoundation

@main @MainActor
struct Entry {
    static func main() async {
        let options = CaptureOptions(Array(CommandLine.arguments.dropFirst()))
        do {
            try await run(options)
        } catch {
            emit(["type": "error", "message": error.localizedDescription])
            exit(1)
        }
    }

    private static func run(_ options: CaptureOptions) async throws {
        switch options.operation {
        case .document:
            emit(["text": try DocumentOCR.read(options.value, knowledge: options.knowledge)])
        case .shortcuts:
            try MovementShortcuts.run(options.value)
        case .fixture:
            try segmentFile(options.value, output: options["--output"])
        case .devices:
            let inputs = microphones().map { ["name": $0.localizedName, "id": $0.uniqueID] }
            let outputs = Devices.voiceOutputs.map { ["name": $0.name, "id": $0.uid] }
            emit(["microphones": inputs, "voiceOutputs": outputs])
        case .browsers:
            var installed: [[String: String]] = []
            for bundle in options.following(options.operation.rawValue) {
                if let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) {
                    installed.append(["id": bundle, "name": app.deletingPathExtension().lastPathComponent])
                }
            }
            emit(["browsers": installed])
        case .sources:
            let sources = AudioProcesses.all().filter { !$0.bundleID.hasPrefix("local.artemio") }
            let rows: [[String: Any]] = sources.map { ["name": $0.name, "pid": $0.pid] }
            emit(["applications": rows])
        case .codex:
            emit(["instances": codexInstances()])
        case .claude:
            emit(["instances": claudeInstances()])
        case .meter:
            try await meter(options)
        case .playback:
            await serve(nil, browserAudio: options.computerOnly)
        case .listen:
            let folder = options.value
            guard !folder.isEmpty else {
                throw AudioError.message("Provide a recording directory after --listen. Use --sources or --devices to list inputs.")
            }
            try makeDirectory(folder)
            let input = MacAudioCapture(directory: folder, echoReference: options.echoReference)
            try await input.start(microphone: options["--microphone"], pid: options.pid, computerOnly: options.computerOnly)
            await serve(input, browserAudio: options.computerOnly)
        }
    }

    private static func makeDirectory(_ path: String) throws {
        try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
    }

    private static func segmentFile(_ path: String, output: String) throws {
        let recording = try AVAudioFile(forReading: URL(fileURLWithPath: path))
        try makeDirectory(output)
        let stream = PCMConverter()
        let sink = SpeechSegments(.fixture, directory: output)
        let format = recording.processingFormat
        let chunk = AVAudioFrameCount(format.sampleRate / 50) // 20 ms per callback
        while recording.framePosition < recording.length {
            guard chunk > 0, let input = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else {
                throw AudioError.message("Unsupported captured audio format for conversion.")
            }
            try recording.read(into: input)
            guard input.frameLength > 0 else { break }
            let speech = try stream.convert(input)
            try sink.append(speech)
        }
        try sink.flush()
    }

    private static func nextLine() async -> String? {
        await Task.detached { readLine() }.value
    }

    private static func meter(_ options: CaptureOptions) async throws {
        guard let channel = CapturedSource(rawValue: options.value), channel != .fixture else {
            throw AudioError.message("Invalid audio source.")
        }
        let input = MacAudioCapture(directory: nil, echoReference: false)
        try await input.start(microphone: options["--microphone"], pid: options.pid, meterSource: channel)
        _ = await nextLine()
        await input.stop()
    }

    private static func serve(_ input: MacAudioCapture?, browserAudio: Bool) async {
        let voice = AnswerVoice()
        while let line = await nextLine(), let command = CaptureCommand(line, browserAudio: browserAudio) {
            switch command {
            case let .flush(identifier):
                await input?.flush()
                emit(["type": "flushed", "id": identifier])
            case let .speak(request):
                voice.speak(request, canPlay: input?.canPlayVoice ?? true)
            case let .microphone(bytes):
                await input?.appendBrowserPCM(bytes)
            case .stopSpeaking:
                await voice.finish()
            }
        }
        await voice.finish()
        await input?.stop()
    }
}
