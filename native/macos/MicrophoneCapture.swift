import AVFoundation

final class MicrophoneCapture: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let queue: DispatchQueue
    private let hostEpoch: Double
    private let onSample: (CMSampleBuffer, Double?) throws -> Void
    private let onError: (String) -> Void
    private let session = AVCaptureSession()
    private var observer: NSObjectProtocol?

    init(queue: DispatchQueue, hostEpoch: Double,
         onSample: @escaping (CMSampleBuffer, Double?) throws -> Void,
         onError: @escaping (String) -> Void) {
        self.queue = queue
        self.hostEpoch = hostEpoch
        self.onSample = onSample
        self.onError = onError
        super.init()
    }

    // Ask AVFoundation for a layout that the recognition pipeline accepts even
    // when the device normally delivers several channels.
    static var speechSettings: [String: Any] {
        [
            AVNumberOfChannelsKey: 1, AVSampleRateKey: 16_000,
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVLinearPCMIsFloatKey: true, AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false,
        ]
    }

    static func select<Input>(uid: String, inputs: @autoclosure () -> [Input],
                              fallback: @autoclosure () -> Input?, id: KeyPath<Input, String>) throws -> Input {
        if !uid.isEmpty, let match = inputs().first(where: { $0[keyPath: id] == uid }) {
            return match
        }
        guard let device = fallback() else {
            throw AudioError.message("This microphone is unavailable. In Settings, switch to the system default.")
        }
        return device
    }

    private func configure(_ device: AVCaptureDevice) throws {
        let source = try AVCaptureDeviceInput(device: device)
        let sink = AVCaptureAudioDataOutput()
        sink.audioSettings = Self.speechSettings
        guard session.canAddInput(source) && session.canAddOutput(sink) else {
            throw AudioError.message("Artёmio could not open this microphone.")
        }
        session.addInput(source)
        session.addOutput(sink)
        sink.setSampleBufferDelegate(self, queue: queue)
    }

    func start(uid: String) throws {
        let input = try Self.select(uid: uid, inputs: microphones(),
                                    fallback: AVCaptureDevice.default(for: .audio), id: \.uniqueID)
        if !uid.isEmpty && input.uniqueID != uid {
            emit(["type": "status", "message": "Selected microphone disconnected; using \(input.localizedName)."])
        }
        try configure(input)
        observer = NotificationCenter.default.addObserver(
            forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: nil
        ) { [weak self] notification in
            let failure = notification.userInfo?[AVCaptureSessionErrorKey] as? Error
            let detail = failure?.localizedDescription ?? "Recording stopped. Check the microphone connection and start Listen again."
            self?.queue.async { [weak self] in self?.onError(detail) }
        }
        session.startRunning()
        if !session.isRunning {
            stop()
            throw AudioError.message("Recording from the microphone failed to start.")
        }
    }

    private func timestamp(_ sample: CMSampleBuffer) -> Double? {
        var time = sample.presentationTimeStamp
        if let sourceClock = session.synchronizationClock {
            time = CMSyncConvertTime(time, from: sourceClock, to: CMClockGetHostTimeClock())
        }
        guard time.seconds.isFinite else { return nil }
        return hostEpoch + time.seconds
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        if !sample.isValid { return }
        do { try onSample(sample, timestamp(sample)) }
        catch { onError(error.localizedDescription) }
    }

    func stop() {
        if let token = observer { NotificationCenter.default.removeObserver(token) }
        observer = nil
        session.stopRunning()
    }
}
