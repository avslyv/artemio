import AVFoundation
import CoreAudio

// Decide what to mix before acquiring hardware. The capture process may not
// appear in the initial list, so its direct lookup remains a fallback.
struct SystemAudioRoute {
    enum Scope: Equatable {
        case only(AudioObjectID)
        case excluding(Set<AudioObjectID>)
    }
    let scope: Scope
    let allowsVoice: Bool

    init(target: pid_t?, processes: [AudioProcess], owner: pid_t = getpid(),
         lookup: () -> AudioObjectID? = AudioProcesses.currentId) throws {
        if let target {
            for process in processes where process.pid == target {
                scope = .only(process.id)
                allowsVoice = target != owner
                return
            }
            throw AudioError.message("The selected app is no longer available for recording. Refresh the list or choose All applications.")
        }

        // Include every audio object hosted by the owner. The direct lookup
        // is needed only if Core Audio's snapshot predates its registration.
        let owned = processes.filter { $0.pid == owner }
        var excluded = Set(owned.map(\.id))
        if owned.isEmpty, let current = lookup() { excluded.insert(current) }
        allowsVoice = !excluded.isEmpty
        for item in processes where item.bundleID.hasPrefix("local.artemio") || item.bundleID == "com.rogueamoeba.arkaudiod" {
            excluded.insert(item.id)
        }
        scope = .excluding(excluded)
    }

    func makeTap() -> CATapDescription {
        let tap: CATapDescription
        switch scope {
        case .only(let id): tap = CATapDescription(stereoMixdownOfProcesses: [id])
        case .excluding(let ids): tap = CATapDescription(stereoGlobalTapButExcludeProcesses: Array(ids))
        }
        tap.uuid = UUID()
        tap.name = "Artёmio computer audio"
        tap.muteBehavior = .unmuted
        tap.isPrivate = true
        return tap
    }
}

// One owner per connection. A failed start must release even a partially
// assembled tap without waiting for a later call to stop().
private final class TapConnection {
    private var tapID: AudioObjectID = 0
    private var deviceID: AudioObjectID = 0
    private var callback: AudioDeviceIOProcID?

    deinit { close() }

    private func sourceFormat() throws -> AVAudioFormat {
        var query = AudioProperty(kAudioTapPropertyFormat, of: tapID).address
        var stream = AudioStreamBasicDescription()
        let capacity = UInt32(MemoryLayout.size(ofValue: stream))
        var bytes = capacity
        let status = AudioObjectGetPropertyData(tapID, &query, 0, nil, &bytes, &stream)
        try checkAudio(status, "Read system audio format")
        guard bytes == capacity, stream.mBytesPerFrame != 0,
              let format = AVAudioFormat(streamDescription: &stream) else {
            throw AudioError.message("Artёmio cannot read this system audio format.")
        }
        return format
    }

    private func attach(_ uid: UUID) throws {
        let member: [String: Any] = [
            kAudioSubTapDriftCompensationKey: true,
            kAudioSubTapUIDKey: uid.uuidString,
        ]
        let configuration: [String: Any] = [
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceNameKey: "Artёmio audio capture",
            kAudioAggregateDeviceTapListKey: [member],
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceIsPrivateKey: true,
        ]
        let status = AudioHardwareCreateAggregateDevice(configuration as CFDictionary, &deviceID)
        try checkAudio(status, "Create system audio input")
    }

    func open(_ route: SystemAudioRoute, consumer: SystemAudioCapture) throws {
        let tap = route.makeTap()
        let created = AudioHardwareCreateProcessTap(tap, &tapID)
        try checkAudio(created, "Create system audio tap")
        let format = try sourceFormat()
        try attach(tap.uuid)
        let attached = AudioDeviceCreateIOProcIDWithBlock(&callback, deviceID, nil) { [weak consumer] _, data, stamp, _, _ in
            consumer?.receive(data, format: format, stamp: stamp.pointee)
        }
        try checkAudio(attached, "Register the system audio input callback")
        let status = AudioDeviceStart(deviceID, callback)
        try checkAudio(status, "Start system audio capture; allow Artёmio under Screen & System Audio Recording if prompted")
    }

    func close() {
        if deviceID != 0 {
            if let registered = callback {
                AudioDeviceStop(deviceID, registered)
                AudioDeviceDestroyIOProcID(deviceID, registered)
                callback = nil
            }
            AudioHardwareDestroyAggregateDevice(deviceID)
            deviceID = 0
        }
        if tapID != 0 {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = 0
        }
    }
}

final class SystemAudioCapture: @unchecked Sendable {
    private let queue: DispatchQueue
    private let hostEpoch: Double
    private let onSample: (AVAudioPCMBuffer, Double?) throws -> Void
    private let onError: (String) -> Void
    private let slots = DispatchSemaphore(value: 24)
    private let faultLock = NSLock()
    private var ioFaultQueued = false
    private var connection: TapConnection?
    private(set) var canPlayVoice = false

    init(queue: DispatchQueue, hostEpoch: Double,
         onSample: @escaping (AVAudioPCMBuffer, Double?) throws -> Void,
         onError: @escaping (String) -> Void) {
        self.queue = queue
        self.hostEpoch = hostEpoch
        self.onSample = onSample
        self.onError = onError
    }

    func start(pid: Int32?) throws {
        let route = try SystemAudioRoute(target: pid, processes: AudioProcesses.all())
        let input = TapConnection()
        try input.open(route, consumer: self)
        connection = input
        canPlayVoice = route.allowsVoice
    }

    func stop() {
        connection?.close()
        connection = nil
    }

    // Only copy on the I/O thread. Never wait here for conversion or recognition.
    fileprivate func receive(_ data: UnsafePointer<AudioBufferList>, format: AVAudioFormat, stamp: AudioTimeStamp) {
        guard data.pointee.mNumberBuffers > 0, data.pointee.mBuffers.mDataByteSize > 0 else { return }
        if slots.wait(timeout: .now()) != .success {
            failFromIO("Audio processing fell behind. Pause Listen and start it again.")
            return
        }
        do {
            let buffer = try copyPCM(data, format: format)
            let time = stamp.mFlags.contains(.hostTimeValid)
                ? hostEpoch + Double(AudioConvertHostTimeToNanos(stamp.mHostTime)) / 1e9 : nil
            queue.async { [self] in
                defer { slots.signal() }
                do { try onSample(buffer, time) }
                catch { onError(error.localizedDescription) }
            }
        } catch {
            slots.signal()
            failFromIO(error.localizedDescription)
        }
    }

    private func failFromIO(_ message: String) {
        let first = faultLock.withLock {
            if ioFaultQueued { return false }
            ioFaultQueued = true
            return true
        }
        if first { queue.async { self.onError(message) } }
    }
}
