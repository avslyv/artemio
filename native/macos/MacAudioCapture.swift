import AVFoundation
import Foundation

private final class CaptureInput {
    private let converter = PCMConverter()
    private var clock = PCMClock()
    private let segments: SpeechSegments

    init(_ source: CapturedSource, directory: String?, sendReference: Bool = false) {
        segments = SpeechSegments(source, directory: directory, sendReference: sendReference)
    }

    func append(_ input: AVAudioPCMBuffer, at timestamp: Double?) throws {
        let duration = Double(input.frameLength) / input.format.sampleRate
        try submit(converter.convert(input), at: timestamp, duration: duration)
    }

    func append(_ input: CMSampleBuffer, at timestamp: Double?) throws {
        try submit(converter.read(input), at: timestamp, duration: CMSampleBufferGetDuration(input).seconds)
    }

    private func submit(_ pcm: AVAudioPCMBuffer, at timestamp: Double?, duration: Double) throws {
        let time = clock.time(timestamp, duration: duration, frames: pcm.frameLength)
        try segments.append(pcm, at: time)
    }

    func flush() throws { try segments.flush() }

    func flushIfIdle() throws { try segments.flushIfIdle() }
}

// A level check uses only the requested source and never writes timed segments.
struct CapturePlan {
    let usesSystemAudio: Bool
    let usesMicrophone: Bool
    let tracksSilence: Bool
    let status: String

    init(meter: CapturedSource?, computerOnly: Bool) {
        usesSystemAudio = meter != .microphone
        usesMicrophone = !computerOnly && meter != .computer
        tracksSilence = meter == nil
        status = computerOnly ? "Starting computer audio…" : "Opening the microphone and system audio inputs…"
    }
}

// Owns the capture session, shared audio timeline and speech segments.
final class MacAudioCapture: @unchecked Sendable {
    private let queue = DispatchQueue(label: "local.artemio.capture")
    private let microphoneInput: CaptureInput
    private let computerInput: CaptureInput
    private var failed = false // Accessed only on queue.
    private var idleTimer: DispatchSourceTimer?
    private let hostEpoch = Date().timeIntervalSince1970 - CMClockGetTime(CMClockGetHostTimeClock()).seconds

    private var microphoneCapture: MicrophoneCapture?
    private lazy var systemAudio = SystemAudioCapture(queue: queue, hostEpoch: hostEpoch,
        onSample: { [weak self] sample, time in try self?.computerInput.append(sample, at: time) },
        onError: { [weak self] message in self?.fail(message) })

    var canPlayVoice: Bool { systemAudio.canPlayVoice }

    init(directory: String?, echoReference: Bool) {
        microphoneInput = CaptureInput(.microphone, directory: directory)
        computerInput = CaptureInput(.computer, directory: directory, sendReference: echoReference)
    }
    func start(microphone: String, pid: Int32?, meterSource: CapturedSource? = nil, computerOnly: Bool = false) async throws {
        let plan = CapturePlan(meter: meterSource, computerOnly: computerOnly)
        if plan.usesMicrophone { try checkMicrophoneAccess() }
        emit(["type": "status", "message": plan.status])
        do {
            if plan.usesSystemAudio { try systemAudio.start(pid: pid) }
            if plan.usesMicrophone { try connectMicrophone(microphone) }
        } catch {
            await stop()
            throw error
        }
        if plan.tracksSilence { startIdleTimer() }
        emit(["type": "started", "backend": "core-audio-process-tap"])
    }

    private func checkMicrophoneAccess() throws {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
            throw AudioError.message("Allow Artёmio microphone access in System Settings → Privacy & Security → Microphone, then reopen the app.")
        }
    }

    private func connectMicrophone(_ uid: String) throws {
        let input = MicrophoneCapture(queue: queue, hostEpoch: hostEpoch,
            onSample: { [weak self] buffer, at in try self?.microphoneInput.append(buffer, at: at) },
            onError: { [weak self] reason in self?.fail(reason) })
        microphoneCapture = input
        try input.start(uid: uid)
    }

    private func startIdleTimer() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .milliseconds(150), repeating: .milliseconds(150))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            do {
                try self.microphoneInput.flushIfIdle()
                try self.computerInput.flushIfIdle()
            }
            catch { self.fail(error.localizedDescription) }
        }
        idleTimer = timer
        timer.resume()
    }

    private func fail(_ message: String) {
        if failed { return }
        failed = true
        let event = ["type": "error", "message": message]
        emit(event)
    }

    // Complete the caller only once all earlier buffers have been processed.
    private func onCaptureQueue(_ work: @escaping @Sendable () -> Void) async {
        await withCheckedContinuation { continuation in
            queue.async {
                work()
                continuation.resume()
            }
        }
    }

    func appendBrowserPCM(_ data: Data) async {
        guard let packet = BrowserPCM(data) else { return }
        let timestamp = Date().timeIntervalSince1970 - BrowserPCM.duration
        await onCaptureQueue {
            guard let pcm = packet.decode() else { return }
            do { try self.microphoneInput.append(pcm, at: timestamp) }
            catch { self.fail(error.localizedDescription) }
        }
    }

    func stop() async {
        idleTimer?.cancel()
        microphoneCapture?.stop()
        microphoneCapture = nil
        systemAudio.stop()
        await flush()
    }

    func flush() async {
        await onCaptureQueue {
            for input in [self.microphoneInput, self.computerInput] {
                do { try input.flush() }
                catch { self.fail(error.localizedDescription) }
            }
        }
    }
}
