import Carbon
import AppKit

// The helper only registers configured arrow shortcuts. Each registration has
// a stable position in the decoded list for the lifetime of the event loop.
final class MovementShortcuts {
    struct Binding: Decodable {
        let direction: String
        let key: UInt32
        let modifiers: UInt32

        var valid: Bool {
            let arrow = (UInt32(kVK_LeftArrow)...UInt32(kVK_UpArrow)).contains(key)
            return arrow && ["Left", "Right", "Down", "Up"].contains(direction)
        }
    }

    private var handler: EventHandlerRef?
    private var registrations: [EventHotKeyRef] = []
    private var actions: [UInt32: String] = [:]
    private let target = GetEventDispatcherTarget()

    deinit {
        for reference in registrations { UnregisterEventHotKey(reference) }
        if let handler { RemoveEventHandler(handler) }
    }

    private func dispatch(_ event: EventRef) -> OSStatus {
        var shortcut = EventHotKeyID()
        let status = GetEventParameter(event, UInt32(kEventParamDirectObject), UInt32(typeEventHotKeyID),
                                       nil, MemoryLayout.size(ofValue: shortcut), nil, &shortcut)
        guard status == noErr, let action = actions[shortcut.id] else { return OSStatus(eventNotHandledErr) }
        let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
        emit(["type": pressed ? "press" : "release", "direction": action])
        return noErr
    }

    private func listen() throws {
        let callback: EventHandlerUPP = { _, input, opaque in
            guard let input, let opaque else { return OSStatus(eventNotHandledErr) }
            let owner = Unmanaged<MovementShortcuts>.fromOpaque(opaque)
            return owner.takeUnretainedValue().dispatch(input)
        }
        let kinds = [kEventHotKeyPressed, kEventHotKeyReleased]
        var events = kinds.map { EventTypeSpec(eventClass: UInt32(kEventClassKeyboard), eventKind: UInt32($0)) }
        let context = Unmanaged.passUnretained(self).toOpaque()
        let result = InstallEventHandler(target, callback, events.count, &events, context, &handler)
        if result != noErr { throw AudioError.message("Could not listen for movement shortcuts (\(result)).") }
    }

    private func register(_ binding: Binding, number: UInt32) throws {
        let identifier = EventHotKeyID(signature: 0x4c434d56, id: number)
        var handle: EventHotKeyRef?
        let status = RegisterEventHotKey(binding.key, binding.modifiers, identifier, target, 0, &handle)
        guard status == noErr, let handle else {
            throw AudioError.message("Movement shortcut for \(binding.direction) is unavailable. Assign a different key combination.")
        }
        actions[number] = binding.direction
        registrations.append(handle)
    }

    static func registrations(for json: String) throws -> [(id: UInt32, binding: Binding)] {
        let raw = Data(json.utf8)
        let bindings = try JSONDecoder().decode([Binding].self, from: raw)
        // Carbon IDs refer to the original positions, including skipped entries.
        return bindings.indices.compactMap { index in
            let binding = bindings[index]
            return binding.valid ? (UInt32(index + 1), binding) : nil
        }
    }

    private func start(_ shortcuts: [(id: UInt32, binding: Binding)]) throws {
        try listen()
        for item in shortcuts {
            try register(item.binding, number: item.id)
        }
    }

    static func run(_ json: String) throws {
        let shortcuts = try registrations(for: json)
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let listener = MovementShortcuts()
        try listener.start(shortcuts)
        DispatchQueue.global().async {
            while let _ = readLine() {}
            exit(EXIT_SUCCESS)
        }
        emit(["type": "ready"])
        withExtendedLifetime(listener) { app.run() }
    }
}
