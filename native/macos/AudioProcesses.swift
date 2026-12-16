import CoreAudio
import AppKit

struct AudioProcess {
    let id: AudioObjectID
    let pid: pid_t
    let bundleID: String

    var name: String {
        if let appName = NSRunningApplication(processIdentifier: pid)?.localizedName { return appName }
        return bundleID.isEmpty ? "Audio process \(pid)" : bundleID
    }
}

enum AudioProcesses {
    static func currentId() -> AudioObjectID? {
        let translation = AudioProperty(kAudioHardwarePropertyTranslatePIDToProcessObject)
        let object = withUnsafeBytes(of: getpid()) { translation.integer(AudioObjectID.self, qualifier: $0) }
        return object == kAudioObjectUnknown ? nil : object
    }

    static func all() -> [AudioProcess] {
        let objects = AudioProperty(kAudioHardwarePropertyProcessObjectList).ids()
        return objects.compactMap { object in
            let process = AudioProperty(kAudioProcessPropertyPID, of: object)
            guard let pid = process.integer(pid_t.self), pid > 0 else { return nil }
            let bundle = AudioProperty(kAudioProcessPropertyBundleID, of: object).string()
            return AudioProcess(id: object, pid: pid, bundleID: bundle)
        }
    }
}
