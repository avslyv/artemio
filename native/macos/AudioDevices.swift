import AVFoundation
import CoreAudio

func microphones() -> [AVCaptureDevice] {
    let sources: [AVCaptureDevice.DeviceType] = [.microphone, .external]
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: sources, mediaType: .audio, position: .unspecified)
    return discovery.devices
}

struct AudioDevice {
    let id: AudioDeviceID
    let name: String
    let uid: String
    let outputs: Int
}

enum Devices {
    static var defaultVoiceOutput: AudioDeviceID {
        AudioProperty(kAudioHardwarePropertyDefaultOutputDevice).integer(AudioDeviceID.self) ?? 0
    }

    static var voiceOutputs: [AudioDevice] {
        AudioProperty(kAudioHardwarePropertyDevices).ids().compactMap { device in
            let streams = AudioProperty(kAudioDevicePropertyStreamConfiguration, of: device, scope: kAudioDevicePropertyScopeOutput)
            let outputs = streams.withBytes(channelCount) ?? 0
            guard outputs > 0 else { return nil }
            let uid = AudioProperty(kAudioDevicePropertyDeviceUID, of: device).string()
            guard !uid.isEmpty else { return nil }
            let name = AudioProperty(kAudioObjectPropertyName, of: device).string()
            return AudioDevice(id: device, name: name, uid: uid, outputs: outputs)
        }
    }

    // AudioBufferList ends in a variable-length array. Validate its bounds first.
    static func channelCount(_ bytes: UnsafeRawBufferPointer) -> Int {
        let offset = MemoryLayout<AudioBufferList>.offset(of: \.mBuffers)!
        guard bytes.count >= offset else { return 0 }
        let count = Int(bytes.load(as: UInt32.self))
        let buffers = UnsafeRawBufferPointer(rebasing: bytes[offset...]).bindMemory(to: AudioBuffer.self)
        guard count <= buffers.count else { return 0 }
        return buffers.prefix(count).reduce(0) { sum, stream in sum + Int(stream.mNumberChannels) }
    }
}
