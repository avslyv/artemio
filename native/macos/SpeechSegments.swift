import AVFoundation
import Foundation

enum CapturedSource: String {
    case microphone = "Me"
    case computer = "Computer"
    case fixture = "Fixture"
}

private struct SpeechChunk {
    let frames: [Float]
    let startedAt: Double
    let voicedFrames: Int
    let speechEndedAt: Double
}

private struct UtteranceBuffer {
    private static let framesPerSecond = 16_000
    private static let splitAfter = framesPerSecond * 8
    private static let maxFrames = framesPerSecond * 16
    private static let splitPause = framesPerSecond / 5
    private static let preRollLimit = framesPerSecond / 4
    private static let endPause = framesPerSecond * 9 / 10
    static let quietInterval = Double(endPause) / Double(framesPerSecond)
    private let minimumSpeech: Int

    private var frames: [Float] = []
    private var preRoll: [Float] = []
    private var silentFrames = 0
    private var speechFrames = 0
    private var startedAt = 0.0
    private var speechEndedAt = 0.0

    init(microphone: Bool) {
        minimumSpeech = Self.framesPerSecond * (microphone ? 160 : 100) / 1000
    }

    var utteranceEnded: Bool { silentFrames >= Self.endPause }
    var hasSpeech: Bool { speechFrames >= minimumSpeech }

    var chunkReady: Bool {
        !frames.isEmpty && (utteranceEnded || frames.count >= Self.maxFrames
            || (frames.count >= Self.splitAfter && silentFrames >= Self.splitPause))
    }

    mutating func discardPreRoll() {
        preRoll.removeAll()
    }

    mutating func append(_ samples: [Float], isSpeech: Bool, at: Double) {
        silentFrames = isSpeech ? 0 : min(Self.endPause, silentFrames + samples.count)
        if frames.isEmpty {
            if !isSpeech {
                preRoll.append(contentsOf: samples)
                if preRoll.count > Self.preRollLimit {
                    preRoll.removeFirst(preRoll.count - Self.preRollLimit)
                }
                return
            }
            frames = preRoll
            startedAt = at - Double(preRoll.count) / Double(Self.framesPerSecond)
            discardPreRoll()
        }
        frames.append(contentsOf: samples)
        if isSpeech {
            speechFrames += samples.count
            speechEndedAt = at + Double(samples.count) / Double(Self.framesPerSecond)
        }
    }

    mutating func takeChunk() -> SpeechChunk? {
        defer { frames.removeAll(); speechFrames = 0 }
        guard hasSpeech, !frames.isEmpty else { return nil }
        return SpeechChunk(frames: frames, startedAt: startedAt, voicedFrames: speechFrames, speechEndedAt: speechEndedAt)
    }
}

final class SpeechSegments {
    private let source: CapturedSource
    private let directory: URL?
    private let sendReference: Bool
    private let publish: ([String: Any]) -> Void
    private let uptime: () -> Double
    private var utterance: UtteranceBuffer
    private var lastMeter = 0.0
    private var lastPacket = 0.0
    private var speaking = false

    init(_ source: CapturedSource, directory: String?, sendReference: Bool = false,
         publish: @escaping ([String: Any]) -> Void = emit,
         uptime: @escaping () -> Double = { ProcessInfo.processInfo.systemUptime }) {
        self.source = source
        self.directory = directory.map { URL(fileURLWithPath: $0, isDirectory: true) }
        self.sendReference = sendReference
        self.publish = publish
        self.uptime = uptime
        utterance = UtteranceBuffer(microphone: source == .microphone)
    }

    private static func rms(_ samples: UnsafeBufferPointer<Float>) -> Float {
        sqrt(samples.reduce(Float(0)) { $0 + $1 * $1 } / Float(samples.count))
    }

    func append(_ pcm: AVAudioPCMBuffer, at timestamp: Double? = nil) throws {
        guard let pointer = pcm.floatChannelData?[0], pcm.frameLength > 0 else { return }
        let samples = UnsafeBufferPointer(start: pointer, count: Int(pcm.frameLength))
        let rms = Self.rms(samples)
        let now = uptime()
        if now - lastMeter > 0.15 {
            publish(["type": "level", "source": source.rawValue, "value": min(1, rms * 8)])
            lastMeter = now
        }
        guard directory != nil else { return }

        let at = timestamp ?? (Date().timeIntervalSince1970 - Double(samples.count) / 16_000)
        if lastPacket != 0 && now - lastPacket >= UtteranceBuffer.quietInterval { utterance.discardPreRoll() }
        lastPacket = now
        if sendReference {
            let reference = samples.map { Int16(max(-32768, min(32767, $0 * 32768))).littleEndian }
            publish(["type": "reference", "at": at, "pcm": reference.withUnsafeBytes { Data($0).base64EncodedString() }])
        }
        if source == .microphone {
            // A click can raise the RMS of a whole device buffer. Measure 20 ms at a time.
            for offset in stride(from: 0, to: samples.count, by: 320) {
                let frame = UnsafeBufferPointer(rebasing: samples[offset..<min(offset + 320, samples.count)])
                try appendFrame(frame, isSpeech: Self.rms(frame) > 0.004, at: at + Double(offset) / 16_000)
            }
        } else {
            try appendFrame(samples, isSpeech: rms > 0.004, at: at)
        }
    }

    private func appendFrame(_ samples: UnsafeBufferPointer<Float>, isSpeech: Bool, at: Double) throws {
        utterance.append(Array(samples), isSpeech: isSpeech, at: at)
        if isSpeech && (source != .microphone || utterance.hasSpeech) { setSpeaking(true) }
        if utterance.chunkReady { try flush() }
        if utterance.utteranceEnded { setSpeaking(false) }
    }

    func flushIfIdle() throws {
        guard uptime() - lastPacket >= UtteranceBuffer.quietInterval else { return }
        try flush()
        setSpeaking(false)
    }

    func flush() throws {
        guard let directory, let chunk = utterance.takeChunk() else { return }
        let url = directory.appendingPathComponent(UUID().uuidString + ".wav")
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(chunk.frames.count))!
        buffer.frameLength = AVAudioFrameCount(chunk.frames.count)
        chunk.frames.withUnsafeBufferPointer {
            buffer.floatChannelData![0].update(from: $0.baseAddress!, count: $0.count)
        }
        do {
            let file = try AVAudioFile(forWriting: url, settings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
            ])
            try file.write(from: buffer)
        }
        publish(["type": "segment", "path": url.path, "source": source.rawValue, "at": chunk.startedAt,
                 "speechEndedAt": chunk.speechEndedAt, "duration": Double(chunk.frames.count) / format.sampleRate,
                 "voicedDuration": Double(chunk.voicedFrames) / format.sampleRate])
    }

    private func setSpeaking(_ value: Bool) {
        guard source != .fixture, speaking != value else { return }
        speaking = value
        publish(["type": "speech", "source": source.rawValue, "active": value])
    }
}
