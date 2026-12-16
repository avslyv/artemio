import CoreAudio
import Foundation

func checkAudio(_ status: OSStatus, _ operation: String) throws {
    if status != noErr {
        throw AudioError.message(operation + " failed (Core Audio \(status)).")
    }
}

// Read the size and the value from the same object and address. A device can
// disappear between the two calls, so never interpret more than was returned.
struct AudioProperty {
    let owner: AudioObjectID
    let address: AudioObjectPropertyAddress

    init(_ selector: AudioObjectPropertySelector, of owner: AudioObjectID = AudioObjectID(kAudioObjectSystemObject),
         scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) {
        self.owner = owner
        address = .init(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    private func read(_ destination: UnsafeMutableRawPointer, bytes: UInt32,
                      qualifier: UnsafeRawBufferPointer? = nil) -> UInt32? {
        var property = address
        var written = bytes
        let status = AudioObjectGetPropertyData(owner, &property, UInt32(qualifier?.count ?? 0),
                                                qualifier?.baseAddress, &written, destination)
        return status == noErr && written <= bytes ? written : nil
    }

    func integer<T: FixedWidthInteger>(_ type: T.Type, qualifier: UnsafeRawBufferPointer? = nil) -> T? {
        var value: T = 0
        let success = withUnsafeMutableBytes(of: &value) { storage in
            let length = UInt32(storage.count)
            return read(storage.baseAddress!, bytes: length, qualifier: qualifier) == length
        }
        return success ? value : nil
    }

    func string() -> String {
        var result: Unmanaged<CFString>?
        let length = UInt32(MemoryLayout.size(ofValue: result))
        let count = withUnsafeMutablePointer(to: &result) { read($0, bytes: length) }
        guard count == length, let result else { return "" }
        return result.takeRetainedValue() as String
    }

    func withBytes<T>(_ decode: (UnsafeRawBufferPointer) -> T) -> T? {
        var property = address
        var capacity: UInt32 = 0
        let status = AudioObjectGetPropertyDataSize(owner, &property, 0, nil, &capacity)
        guard status == noErr, capacity > 0 else { return nil }
        return withUnsafeTemporaryAllocation(byteCount: Int(capacity), alignment: MemoryLayout<AudioBufferList>.alignment) { buffer in
            guard let start = buffer.baseAddress, let count = read(start, bytes: capacity) else { return nil }
            return decode(UnsafeRawBufferPointer(start: start, count: Int(count)))
        }
    }

    func ids() -> [AudioObjectID] {
        withBytes { Array($0.bindMemory(to: AudioObjectID.self)) } ?? []
    }
}
