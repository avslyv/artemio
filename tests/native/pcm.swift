import AVFoundation
import CoreAudio
import Foundation

@main struct PCMTests {
    static func checkCommands() {
        let options = CaptureOptions(["--listen", "first", "--meter", "Me", "--listen", "second", "--pid", "-9"])
        precondition(options.operation == .meter && options.value == "Me")
        precondition(options["--listen"] == "first" && options.pid == -9)
        precondition(CaptureOptions(["--play-answers", "--devices"]).operation == .devices)
        precondition(CaptureOptions(["--devices", "--read-document", "x"]).operation == .document)
        precondition(CaptureOptions(["--listen"]).value == "")
        precondition(CaptureOptions(["--pid", "invalid"]).pid == nil)
        precondition(CaptureCommand("flush:a:b", browserAudio: false) == .flush("a:b"))
        precondition(CaptureCommand("speak:{\"text\":\"a:b\"}", browserAudio: false) == .speak("{\"text\":\"a:b\"}"))
        precondition(CaptureCommand("mic-pcm:AQID", browserAudio: true) == .microphone(Data([1, 2, 3])))
        precondition(CaptureCommand("mic-pcm:AQID", browserAudio: false) == nil)
        precondition(CaptureCommand("mic-pcm:!", browserAudio: true) == nil)
        precondition(CaptureCommand("stop-speaking", browserAudio: false) == .stopSpeaking)
        precondition(CaptureCommand("stop-speaking:", browserAudio: false) == nil)
        print("PASS: helper option precedence and control messages preserve their payloads")
    }

    static func checkAudioRoutes() throws {
        let processes = [
            AudioProcess(id: 1, pid: 10, bundleID: "player"),
            AudioProcess(id: 2, pid: 20, bundleID: "local.artemio.helper"),
            AudioProcess(id: 3, pid: 30, bundleID: "com.rogueamoeba.arkaudiod"),
            AudioProcess(id: 4, pid: 40, bundleID: "other"),
        ]
        let all = try SystemAudioRoute(target: nil, processes: processes, owner: 40) {
            fatalError("Owner was already listed")
        }
        precondition(all.scope == .excluding([2, 3, 4]) && all.allowsVoice)
        let fallback = try SystemAudioRoute(target: nil, processes: processes, owner: 50) { 5 }
        precondition(fallback.scope == .excluding([2, 3, 5]) && fallback.allowsVoice)
        let missing = try SystemAudioRoute(target: nil, processes: processes, owner: 50) { nil }
        precondition(missing.scope == .excluding([2, 3]) && !missing.allowsVoice)
        let own = try SystemAudioRoute(target: 40, processes: processes, owner: 40)
        precondition(own.scope == .only(4) && !own.allowsVoice)
        let other = try SystemAudioRoute(target: 10, processes: processes, owner: 40)
        precondition(other.scope == .only(1) && other.allowsVoice)
        do {
            _ = try SystemAudioRoute(target: 100, processes: processes)
            fatalError("A missing application must not switch to global capture")
        } catch {
            precondition(error.localizedDescription.contains("no longer available"))
        }
        print("PASS: system audio selects the requested process and avoids replaying its own output")

        struct Input { let id: String }
        let primary = Input(id: "primary")
        let headset = Input(id: "headset")
        let selected = try MicrophoneCapture.select(uid: headset.id, inputs: [primary, headset], fallback: nil, id: \.id)
        precondition(selected.id == headset.id)
        for requested in ["", "removed"] {
            let device = try MicrophoneCapture.select(uid: requested, inputs: [headset], fallback: primary, id: \.id)
            precondition(device.id == primary.id)
        }
        do {
            _ = try MicrophoneCapture.select(uid: "removed", inputs: [headset], fallback: nil, id: \.id)
            fatalError("A disconnected microphone without a default must report an error")
        } catch {
            precondition(error.localizedDescription.contains("microphone is unavailable"))
        }
        print("PASS: missing microphone falls back to the default or reports no input")

        let config = MicrophoneCapture.speechSettings
        precondition(config[AVFormatIDKey] as? AudioFormatID == kAudioFormatLinearPCM)
        precondition(config[AVSampleRateKey] as? Int == 16_000 && config[AVNumberOfChannelsKey] as? Int == 1)
        precondition(config[AVLinearPCMIsFloatKey] as? Bool == true && config[AVLinearPCMBitDepthKey] as? Int == 32)
        precondition(config[AVLinearPCMIsBigEndianKey] as? Bool == false && config[AVLinearPCMIsNonInterleaved] as? Bool == false)
        print("PASS: speech input requests mono 16 kHz interleaved Float32 PCM")
    }

    static func checkCapturePlan() {
        let cases: [(CapturedSource?, Bool, Bool, Bool, Bool)] = [
            (nil, false, true, true, true),
            (nil, true, true, false, true),
            (.microphone, false, false, true, false),
            (.computer, false, true, false, false),
            (.microphone, true, false, false, false),
            (.computer, true, true, false, false),
        ]
        for (meter, computerOnly, system, mic, timed) in cases {
            let plan = CapturePlan(meter: meter, computerOnly: computerOnly)
            precondition(plan.usesSystemAudio == system)
            precondition(plan.usesMicrophone == mic)
            precondition(plan.tracksSilence == timed)
            precondition(plan.status == (computerOnly ? "Starting computer audio…" : "Opening the microphone and system audio inputs…"))
        }
        print("PASS: capture inputs and silence timer match the selected source")
    }

    static func checkBrowserPCM() {
        for size in [0, 3199, 3201] {
            precondition(BrowserPCM(Data(count: size)) == nil)
        }
        var packet = Data(repeating: 0, count: 3200)
        packet[1] = 0x80
        packet[3] = 0x40
        packet[3198] = 0xff
        packet[3199] = 0x7f
        guard let audio = BrowserPCM(packet)?.decode(), let samples = audio.floatChannelData?[0] else {
            fatalError("A complete browser microphone packet must decode")
        }
        precondition(audio.frameLength == 1600 && audio.format.channelCount == 1)
        precondition(audio.format.sampleRate == 16000 && BrowserPCM.duration == 0.1)
        precondition(samples[0] == -1 && samples[1] == 0.5 && samples[2] == 0)
        precondition(samples[1599] == Float(32767) / 32768)
        print("PASS: browser packets retain signed PCM values, duration and channel layout")
    }

    static func main() throws {
        checkBrowserPCM()
        checkCapturePlan()
        checkCommands()
        try checkAudioRoutes()
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 2, mDataByteSize: 0, mData: nil))
        precondition(withUnsafeBytes(of: list, Devices.channelCount) == 2)
        list.mNumberBuffers = 2
        precondition(withUnsafeBytes(of: list, Devices.channelCount) == 0)
        precondition(Devices.channelCount(UnsafeRawBufferPointer(start: nil, count: 0)) == 0)
        print("PASS: output device channel count rejects a truncated stream configuration")

        let shortcuts = try JSONDecoder().decode([MovementShortcuts.Binding].self, from: Data("""
        [{"key":123,"modifiers":768,"direction":"Left"},{"key":126,"modifiers":0,"direction":"Up"},
         {"key":122,"modifiers":768,"direction":"Right"},{"key":124,"modifiers":768,"direction":"Other"}]
        """.utf8))
        precondition(shortcuts.filter(\.valid).map(\.direction) == ["Left", "Up"])
        print("PASS: movement shortcuts accept only the four arrows and known directions")

        let positions = try MovementShortcuts.registrations(for: """
        [{"key":122,"modifiers":0,"direction":"Left"},{"key":123,"modifiers":256,"direction":"Left"},
         {"key":124,"modifiers":0,"direction":"Other"},{"key":125,"modifiers":512,"direction":"Down"}]
        """)
        precondition(positions.map(\.id) == [2, 4])
        precondition(positions.map { $0.binding.direction } == ["Left", "Down"])
        precondition(positions.map { $0.binding.modifiers } == [256, 512])
        print("PASS: filtered movement shortcuts retain their original registration numbers")

        var clock = PCMClock()
        precondition(clock.time(100, duration: 0.1, frames: 1365) == 100)
        let next = clock.time(100.1, duration: 0.1, frames: 1728)!
        precondition(abs(next - (100 + 1365.0 / 16000)) < 0.00001)
        precondition(clock.time(101, duration: 0.1, frames: 1600) == 101)
        print("PASS: resampled audio timestamps stay contiguous and reset after an input gap")

        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        var clockTime = 10.0
        var activity: [Bool] = []
        let segmenter = SpeechSegments(.computer, directory: directory.path, publish: { event in
            if event["type"] as? String == "speech", let active = event["active"] as? Bool {
                activity.append(active)
            }
        }, uptime: { clockTime })
        let speech = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!, frameCapacity: 1920)!
        speech.frameLength = 1920
        let data = speech.floatChannelData![0]
        for i in 0..<1920 { data[i] = 0.1 }
        var meterEvents: [String] = []
        let meter = SpeechSegments(.computer, directory: nil, publish: { event in
            if let type = event["type"] as? String { meterEvents.append(type) }
        }, uptime: { clockTime })
        try meter.append(speech)
        try meter.flush()
        precondition(meterEvents == ["level"])
        print("PASS: audio check meters input without buffering speech or writing a segment")
        try segmenter.append(speech, at: 100)
        precondition(activity == [true])
        try segmenter.flush()
        precondition(activity == [true], "Flushing a chunk must preserve ongoing speech activity")
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<6 { try segmenter.append(speech) }
        precondition(activity == [true], "A short pause after a split must not end the turn")
        for _ in 0..<2 { try segmenter.append(speech) }
        precondition(activity == [true, false], "Silence must end the turn even when the last segment has already been flushed")
        for i in 0..<1920 { data[i] = 0.1 }
        try segmenter.append(speech)
        precondition(activity == [true, false, true])
        clockTime += 1
        try segmenter.flushIfIdle()
        precondition(activity == [true, false, true, false])
        print("PASS: a manual or timed split does not mark speech ended until the capture is quiet")

        let phraseDirectory = directory.appendingPathComponent("phrases")
        try FileManager.default.createDirectory(at: phraseDirectory, withIntermediateDirectories: false)
        var phraseActivity: [Bool] = []
        let phrase = SpeechSegments(.computer, directory: phraseDirectory.path, publish: { event in
            if event["type"] as? String == "speech", let active = event["active"] as? Bool {
                phraseActivity.append(active)
            }
        })
        for _ in 0..<68 { try phrase.append(speech) } // Slightly over eight seconds of uninterrupted speech.
        let midPhraseFiles = try FileManager.default.contentsOfDirectory(atPath: phraseDirectory.path)
        precondition(midPhraseFiles.isEmpty, "The eight-second target must not interrupt ongoing speech")
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<2 { try phrase.append(speech) }
        let afterPauseFiles = try FileManager.default.contentsOfDirectory(atPath: phraseDirectory.path)
        precondition(afterPauseFiles.count == 1 && phraseActivity == [true], "A short pause can split a long segment without ending the turn")
        let savedPhrase = try AVAudioFile(forReading: phraseDirectory.appendingPathComponent(afterPauseFiles[0]))
        precondition(savedPhrase.length == 70 * 1920, "The segment must retain all audio through the pause")
        for i in 0..<1920 { data[i] = 0.1 }
        for _ in 0..<134 { try phrase.append(speech) }
        let afterLimitFiles = try FileManager.default.contentsOfDirectory(atPath: phraseDirectory.path)
        precondition(afterLimitFiles.count == 2 && phraseActivity == [true], "Continuous speech needs a bounded segment length")
        print("PASS: long speech splits on a pause and has a hard duration limit")

        var microphoneTurns: [String] = []
        let microphone = SpeechSegments(.microphone, directory: directory.path, publish: { event in
            if event["type"] as? String == "segment" { microphoneTurns.append("segment") }
            if let active = event["active"] as? Bool { microphoneTurns.append(active ? "start" : "end") }
        }, uptime: { clockTime })
        for i in 0..<1920 { data[i] = i < 80 ? 0.9 : 0 }
        try microphone.append(speech)
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<8 { try microphone.append(speech) }
        precondition(microphoneTurns.isEmpty, "A short click must produce neither a speech event nor a transcript segment")

        for i in 0..<1920 { data[i] = 0.1 }
        for _ in 0..<2 { try microphone.append(speech) }
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<6 { try microphone.append(speech) }
        precondition(microphoneTurns == ["start"], "A natural 720 ms pause must stay inside the microphone turn")
        for i in 0..<1920 { data[i] = 0.1 }
        for _ in 0..<2 { try microphone.append(speech) }
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<8 { try microphone.append(speech) }
        precondition(microphoneTurns == ["start", "segment", "end"])
        print("PASS: microphone ignores a short click and keeps speech around a natural pause in one segment")

        let prefixDirectory = directory.appendingPathComponent("pre-roll")
        try FileManager.default.createDirectory(at: prefixDirectory, withIntermediateDirectories: false)
        var chunkEvents: [(path: String, at: Double)] = []
        var microphoneEvents: [String] = []
        let withPreRoll = SpeechSegments(.microphone, directory: prefixDirectory.path, publish: { event in
            if event["type"] as? String == "segment", let path = event["path"] as? String, let at = event["at"] as? Double {
                precondition(abs((event["speechEndedAt"] as? Double ?? 0) - 20.24) < 0.00001)
                chunkEvents.append((path, at))
                microphoneEvents.append("segment")
            } else if event["type"] as? String == "speech", let active = event["active"] as? Bool {
                precondition(event["source"] as? String == "Me")
                microphoneEvents.append(active ? "start" : "end")
            }
        }, uptime: { clockTime })
        for i in 0..<1920 { data[i] = 0 }
        for _ in 0..<3 { try withPreRoll.append(speech) }
        for i in 0..<1920 { data[i] = 0.1 }
        try withPreRoll.append(speech, at: 20)
        try withPreRoll.append(speech, at: 20.12)
        clockTime += 1
        try withPreRoll.flushIfIdle()
        precondition(microphoneEvents == ["start", "segment", "end"], "Microphone activity must cover the segment until it is published")
        precondition(chunkEvents.count == 1 && abs(chunkEvents[0].at - 19.75) < 0.00001)
        let chunk = try AVAudioFile(forReading: URL(fileURLWithPath: chunkEvents[0].path))
        precondition(chunk.length == 4000 + 3840, "Store the last 250 ms of pre-roll with the utterance")
        print("PASS: the speech chunk keeps bounded pre-roll and its adjusted timestamp")

        checkInvalidBuffers()
        for channels: UInt32 in 1...3 {
            try checkMicrophone(channels: channels)
        }
        try checkCopy(interleaved: true)
        try checkCopy(interleaved: false)
    }

    static func checkInvalidBuffers() {
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2)!
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: 0, mData: nil))
        let cases: [(UInt32, UInt32, String)] = [
            (0, 0, "The system audio buffer contains invalid data."),
            (1, 0, "The system audio buffer contains no samples."),
            (1, 3, "The system audio buffer contains invalid data."),
            (1, 4, "Restart Listen to use the new system audio channel layout."),
        ]
        for (planes, bytes, message) in cases {
            list.mNumberBuffers = planes
            list.mBuffers.mDataByteSize = bytes
            do {
                _ = try copyPCM(&list, format: format)
                fatalError("Unexpected success for invalid PCM")
            } catch {
                precondition(error.localizedDescription == message)
            }
        }
        print("PASS: empty, incomplete and mismatched audio planes preserve diagnostic messages")
    }

    private static let rate: Int32 = 48_000
    private static let frames = Int(rate / 10)

    // Build 100 ms of silence without a channel-layout tag, as seen in capture callbacks.
    static func microphoneSample(channels: UInt32) throws -> CMSampleBuffer {
        let stride = UInt32(MemoryLayout<Float>.size) * channels
        var stream = AudioStreamBasicDescription()
        stream.mChannelsPerFrame = channels
        stream.mBitsPerChannel = 32
        stream.mBytesPerFrame = stride
        stream.mFramesPerPacket = 1
        stream.mBytesPerPacket = stride
        stream.mSampleRate = Double(rate)
        stream.mFormatID = kAudioFormatLinearPCM
        stream.mFormatFlags = kAudioFormatFlagsNativeFloatPacked
        var audio: CMAudioFormatDescription?
        let status = CMAudioFormatDescriptionCreate(
            allocator: nil, asbd: &stream, layoutSize: 0, layout: nil,
            magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &audio
        )
        precondition(status == noErr)
        let size = Int(stride) * frames
        let block = try CMBlockBuffer(length: size)
        try block.fillDataBytes(with: 0)
        let period = CMTime(value: 1, timescale: rate)
        let timing = CMSampleTimingInfo(duration: period, presentationTimeStamp: .zero, decodeTimeStamp: .invalid)
        return try CMSampleBuffer(dataBuffer: block, formatDescription: audio!, numSamples: frames,
                                  sampleTimings: [timing], sampleSizes: [Int(stride)])
    }

    static func checkMicrophone(channels: UInt32) throws {
        emit(["channels": channels, "test": "microphone"])
        let sample = try microphoneSample(channels: channels)
        let converter = PCMConverter()
        do {
            let buffer = try converter.read(sample)
            precondition(channels <= 2, "Accepted unsupported channel layout")
            precondition(buffer.frameLength > 0)
            precondition(buffer.format.channelCount == 1)
            precondition(buffer.format.sampleRate == 16_000)
            print("PASS: microphone CMSampleBuffer with \(channels) channels and no layout")
        } catch {
            guard channels == 3 else { throw error }
            precondition(error.localizedDescription.contains("Unsupported captured audio format"))
            print("PASS: unsupported microphone layout throws instead of crashing")
        }
    }

    static func checkCopy(interleaved: Bool) throws {
        let layout = interleaved ? "interleaved" : "planar"
        let stereo = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(rate),
                                   channels: 2, interleaved: interleaved)!
        let input = AVAudioPCMBuffer(pcmFormat: stereo, frameCapacity: AVAudioFrameCount(frames))!
        input.frameLength = input.frameCapacity
        let sourceList = input.mutableAudioBufferList
        let storage = UnsafeMutableAudioBufferListPointer(sourceList)
        func fill(_ amplitude: Float) {
            for plane in storage {
                let bytes = UnsafeMutableRawBufferPointer(start: plane.mData, count: Int(plane.mDataByteSize))
                bytes.bindMemory(to: Float.self).update(repeating: amplitude)
            }
        }
        let level: Float = 0.25
        fill(level)
        let snapshot = try copyPCM(UnsafePointer(sourceList), format: stereo)
        fill(0) // Simulate reuse of the original callback storage.

        let resampler = PCMConverter()
        let outputs = try (0..<10).map { _ in try resampler.convert(snapshot) }
        let lengths = outputs.map { Int($0.frameLength) }
        emit(["frameCounts": lengths, "layout": layout])
        precondition((15_500...16_000).contains(lengths.reduce(0, +)), "Unexpected resampled duration")
        let tail = outputs.last!
        precondition(tail.format.channelCount == 1)
        precondition(tail.format.sampleRate == 16_000)
        let pcm = UnsafeBufferPointer(start: tail.floatChannelData![0], count: Int(tail.frameLength))
        let steady = pcm.dropFirst(100)
        let mean = steady.reduce(0, +) / Float(steady.count)
        precondition(abs(level - mean) < 0.01, "Captured speech amplitude was corrupted")

        storage[0].mDataByteSize -= 1
        defer { storage[0].mDataByteSize += 1 }
        do {
            _ = try copyPCM(UnsafePointer(sourceList), format: stereo)
            fatalError("Accepted malformed PCM")
        } catch {
            print("PASS: \(layout) copy, ownership, resampling and invalid-buffer rejection")
        }
    }
}
