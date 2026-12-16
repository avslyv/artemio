import AVFoundation
import CoreAudio
import Foundation

// The converter can carry frames across input callbacks. Keep the output
// samples contiguous and re-anchor when the input device jumps or restarts.
struct PCMClock {
    private var nextInput: Double?
    private var nextOutput: Double?

    mutating func time(_ timestamp: Double?, duration: Double, frames: AVAudioFrameCount) -> Double? {
        guard let timestamp, duration.isFinite else {
            nextInput = nil
            nextOutput = nil
            return nil
        }
        if nextInput.map({ abs(timestamp - $0) > 0.06 }) ?? true {
            nextOutput = timestamp
        }
        nextInput = timestamp + duration
        let start = nextOutput ?? timestamp
        nextOutput = start + Double(frames) / 16000
        return start
    }
}

// The browser bridge delivers one 100 ms packet of signed little-endian PCM per message.
struct BrowserPCM: Sendable {
    private static let frames = 1600
    private static let rate = 16_000.0
    private static let sampleBytes = MemoryLayout<Int16>.size
    static let duration = Double(frames) / rate
    private let data: Data

    init?(_ data: Data) {
        guard data.count == Self.frames * Self.sampleBytes else { return nil }
        self.data = data
    }

    func decode() -> AVAudioPCMBuffer? {
        let count = AVAudioFrameCount(Self.frames)
        guard let format = AVAudioFormat(standardFormatWithSampleRate: Self.rate, channels: 1),
              let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count),
              let samples = pcm.floatChannelData?[0] else { return nil }
        pcm.frameLength = count
        data.withUnsafeBytes { bytes in
            for index in 0..<Self.frames {
                let sample = bytes.loadUnaligned(fromByteOffset: index * Self.sampleBytes, as: Int16.self)
                samples[index] = Float(Int16(littleEndian: sample)) / 32768
            }
        }
        return pcm
    }
}

private func frameCount(bytes: UInt32?, in format: AVAudioFormat) throws -> AVAudioFrameCount {
    let bytesPerFrame = format.streamDescription.pointee.mBytesPerFrame
    guard let bytes, bytesPerFrame > 0 else {
        throw AudioError.message("The system audio buffer contains invalid data.")
    }
    let frames = bytes.quotientAndRemainder(dividingBy: bytesPerFrame)
    if frames.remainder != 0 { throw AudioError.message("The system audio buffer contains invalid data.") }
    return frames.quotient
}

private func copyPlane(_ plane: AudioBuffer, into target: AudioBuffer) throws {
    guard plane.mDataByteSize == target.mDataByteSize, let address = plane.mData, let output = target.mData else {
        throw AudioError.message("Restart Listen to use the new system audio format.")
    }
    let bytes = Int(target.mDataByteSize)
    let input = UnsafeRawBufferPointer(start: address, count: bytes)
    UnsafeMutableRawBufferPointer(start: output, count: bytes).copyMemory(from: input)
}

private func allocatePCM(for format: AVAudioFormat, bytesPerPlane: UInt32?) throws -> AVAudioPCMBuffer {
    let count = try frameCount(bytes: bytesPerPlane, in: format)
    guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count) else {
        throw AudioError.message("The system audio buffer contains no samples.")
    }
    buffer.frameLength = count
    return buffer
}

// The tap owns the source memory until its callback returns. Never resize or
// retain its planes. The destination format determines the expected byte counts.
func copyPCM(_ list: UnsafePointer<AudioBufferList>, format: AVAudioFormat) throws -> AVAudioPCMBuffer {
    let planes = UnsafeMutableAudioBufferListPointer(.init(mutating: list))
    let byteCount = planes.first?.mDataByteSize
    let snapshot = try allocatePCM(for: format, bytesPerPlane: byteCount)
    let output = UnsafeMutableAudioBufferListPointer(snapshot.mutableAudioBufferList)
    guard planes.count == output.count else {
        throw AudioError.message("Restart Listen to use the new system audio channel layout.")
    }
    for (input, target) in zip(planes, output) {
        try copyPlane(input, into: target)
    }
    return snapshot
}

final class PCMConverter {
    private let mono = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
    private var active: AVAudioConverter?

    private func resampler(for format: AVAudioFormat) throws -> AVAudioConverter {
        if let active, active.inputFormat == format { return active }
        active = AVAudioConverter(from: format, to: mono)
        guard let active else { throw AudioError.message("Unsupported captured audio format for conversion.") }
        active.primeMethod = .none
        return active
    }

    func convert(_ input: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer {
        let stream = try resampler(for: input.format)
        let frames = Double(input.frameLength) * mono.sampleRate / input.format.sampleRate
        let capacity = AVAudioFrameCount(frames.rounded(.up)) + 128
        guard let result = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: capacity) else {
            throw AudioError.message("Audio conversion failed.")
        }
        // Keep the stream open and offer exactly one chunk for each callback.
        var chunk: AVAudioPCMBuffer? = input
        var failure: NSError?
        let outcome = stream.convert(to: result, error: &failure) { _, flag in
            defer { chunk = nil }
            flag.pointee = chunk == nil ? .noDataNow : .haveData
            return chunk
        }
        if outcome != .error { return result }
        if let failure { throw failure }
        throw AudioError.message("Audio conversion failed.")
    }

    func read(_ sample: CMSampleBuffer) throws -> AVAudioPCMBuffer {
        let format = try inputFormat(of: sample)
        guard let count = Int32(exactly: sample.numSamples), count > 0 else {
            throw AudioError.message("Empty captured audio.")
        }
        let capacity = AVAudioFrameCount(count)
        guard let owned = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else {
            throw AudioError.message("Empty captured audio.")
        }
        owned.frameLength = capacity
        let destination = owned.mutableAudioBufferList
        let code = CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: count, into: destination)
        if code != noErr { throw AudioError.message("Couldn't copy captured audio (\(code)).") }
        return try convert(owned)
    }

    private func inputFormat(of sample: CMSampleBuffer) throws -> AVAudioFormat {
        guard let descriptor = sample.formatDescription else { throw AudioError.message("The recording has no audio format information.") }
        guard let stream = CMAudioFormatDescriptionGetStreamBasicDescription(descriptor),
              stream.pointee.mFormatID == kAudioFormatLinearPCM,
              stream.pointee.mChannelsPerFrame != 0, stream.pointee.mSampleRate > 0,
              let source = AVAudioFormat(streamDescription: stream) else {
            throw AudioError.message("Unsupported captured audio format for this input. Switch microphones and start Listen again.")
        }
        return source
    }
}
