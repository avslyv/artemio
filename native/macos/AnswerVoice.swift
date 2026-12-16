import AVFoundation
import AudioToolbox
import CoreAudio
import Foundation
import NaturalLanguage

@MainActor final class AnswerVoice {
    struct Request: Decodable { let id: String; let text: String; let device: String; let language: String }
    private static let unavailable = "The selected audio output is unavailable. Reconnect it or choose another output in Settings."
    private static let failed = "Artёmio could not speak the answer. Check your macOS speech voices and audio output."
    private var id: String?
    private var synthesizer: Process?
    private var queue: AudioQueueRef?
    private var task: Task<Void, Never>?

    func speak(_ json: Substring, canPlay: Bool = true) {
        guard let request = try? JSONDecoder().decode(Request.self, from: Data(json.utf8)) else { return }
        stop()
        id = request.id
        guard canPlay else {
            stop(error: "Voice playback is unavailable while system audio is being captured.")
            return
        }
        task = Task { await play(request) }
    }

    func stop(error: String? = nil) {
        task?.cancel()
        task = nil
        if let synthesizer, synthesizer.isRunning { synthesizer.terminate() }
        synthesizer = nil
        if let queue { AudioQueueDispose(queue, true) }
        queue = nil
        if let id {
            var result: [String: Any] = ["type": "voice-finished", "id": id]
            if let error { result["message"] = error }
            emit(result)
        }
        id = nil
    }

    func finish() async {
        let current = task
        stop()
        await current?.value
    }

    private func play(_ request: Request) async {
        guard id == request.id else { return }
        let outputs = Devices.voiceOutputs
        let outputDevice = request.device.isEmpty
            ? outputs.first { $0.id == Devices.defaultVoiceOutput }
            : outputs.first { $0.uid == request.device }
        guard let device = outputDevice?.uid else { stop(error: Self.unavailable); return }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            let input = directory.appendingPathComponent("answer.txt")
            let output = directory.appendingPathComponent("answer.wav")
            try request.text.write(to: input, atomically: true, encoding: .utf8)
            let locales = ["Russian": "ru", "English": "en", "French": "fr", "Spanish": "es", "German": "de", "Italian": "it", "Portuguese": "pt"]
            let voices = ["ru": "Milena", "en": "Samantha", "fr": "Thomas", "es": "Mónica", "de": "Anna", "it": "Alice", "pt": "Joana"]
            let locale = locales[request.language] ?? NLLanguageRecognizer.dominantLanguage(for: request.text)?.rawValue
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/say")
            process.arguments = (locale.flatMap { voices[$0] }.map { ["-v", $0] } ?? [])
                + ["--data-format=LEI16@24000", "-o", output.path, "-f", input.path]
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            synthesizer = process
            let status = try await withCheckedThrowingContinuation { (done: CheckedContinuation<Int32, Error>) in
                process.terminationHandler = { done.resume(returning: $0.terminationStatus) }
                do { try process.run() } catch { done.resume(throwing: error) }
            }
            guard id == request.id else { return }
            synthesizer = nil
            guard status == 0 else { stop(error: Self.failed); return }
            guard Devices.voiceOutputs.contains(where: { $0.uid == device }) else { stop(error: Self.unavailable); return }
            try beginPlayback(output, device: device)
            while id == request.id, let queue {
                try await Task.sleep(nanoseconds: 150_000_000)
                guard id == request.id else { return }
                var running: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
                guard Devices.voiceOutputs.contains(where: { $0.uid == device }) else { stop(error: Self.unavailable); return }
                try checkAudio(AudioQueueGetProperty(queue, kAudioQueueProperty_IsRunning, &running, &size), "Check voice playback")
                if running == 0 { stop(); return }
            }
        } catch {
            if id == request.id { stop(error: Self.failed) }
        }
    }

    private func beginPlayback(_ url: URL, device: String) throws {
        let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatInt16, interleaved: true)
        guard file.length > 0, let pcm = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)) else {
            throw AudioError.message(Self.failed)
        }
        try file.read(into: pcm)
        var format = pcm.format.streamDescription.pointee
        var output: AudioQueueRef?
        try checkAudio(AudioQueueNewOutput(&format, { _, _, _ in }, nil, nil, nil, 0, &output), "Create voice output queue")
        guard let output else { throw AudioError.message(Self.failed) }
        queue = output
        let uid = device as CFString
        try withUnsafePointer(to: uid) { pointer in
            try checkAudio(AudioQueueSetProperty(output, kAudioQueueProperty_CurrentDevice, pointer, UInt32(MemoryLayout<CFString>.size)), "Select audio output")
        }
        let audio = pcm.audioBufferList.pointee.mBuffers
        var buffer: AudioQueueBufferRef?
        try checkAudio(AudioQueueAllocateBuffer(output, audio.mDataByteSize, &buffer), "Allocate voice audio")
        guard let buffer, let data = audio.mData else { throw AudioError.message(Self.failed) }
        memcpy(buffer.pointee.mAudioData, data, Int(audio.mDataByteSize))
        buffer.pointee.mAudioDataByteSize = audio.mDataByteSize
        try checkAudio(AudioQueueEnqueueBuffer(output, buffer, 0, nil), "Queue voice audio")
        try checkAudio(AudioQueueStart(output, nil), "Start voice playback")
        try checkAudio(AudioQueueStop(output, false), "Drain voice playback")
    }
}
