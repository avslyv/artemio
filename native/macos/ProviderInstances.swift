import AppKit
import Darwin
import Foundation

// Read argument boundaries from the OS. Keep only the requested environment fields.
private func processArguments(_ pid: pid_t, environmentKeys: Set<String>) -> (args: [String], environment: [String: String])? {
    var mib = [CTL_KERN, KERN_PROCARGS2, pid]
    var count = 0
    guard sysctl(&mib, 3, nil, &count, nil, 0) == 0, count >= 4, count <= 2_097_152 else { return nil }
    var bytes = [UInt8](repeating: 0, count: count)
    guard bytes.withUnsafeMutableBytes({ sysctl(&mib, 3, $0.baseAddress, &count, nil, 0) }) == 0, count >= 4 else { return nil }
    let argc = Int(bytes.withUnsafeBytes { $0.loadUnaligned(as: Int32.self) })
    guard argc > 0, argc <= count else { return nil }
    var index = MemoryLayout<Int32>.size
    func field() -> String? {
        let start = index
        while index < count && bytes[index] != 0 { index += 1 }
        guard index < count else { return nil }
        defer { index += 1 }
        return String(decoding: bytes[start..<index], as: UTF8.self)
    }
    _ = field() // Executable path before argv, followed by NUL padding.
    while index < count && bytes[index] == 0 { index += 1 }
    var args: [String] = []
    for _ in 0..<argc {
        guard let arg = field() else { return nil }
        args.append(arg)
    }
    var environment: [String: String] = [:]
    while let entry = field(), !entry.isEmpty {
        guard let separator = entry.firstIndex(of: "=") else { continue }
        let key = String(entry[..<separator])
        if environmentKeys.contains(key) {
            let value = entry[entry.index(after: separator)...]
            if !value.isEmpty { environment[key] = String(value) }
        }
    }
    return (args, environment)
}

private func codexProcessProfile(_ pid: pid_t) -> (home: String?, userData: String?) {
    guard let process = processArguments(pid, environmentKeys: ["CODEX_HOME", "CODEX_ELECTRON_USER_DATA_PATH"]) else {
        return (nil, nil)
    }
    var userData: String?
    var nextIsUserData = false
    for arg in process.args {
        if nextIsUserData { userData = arg; nextIsUserData = false }
        else if arg == "--user-data-dir" { nextIsUserData = true }
        else if arg.hasPrefix("--user-data-dir=") { userData = String(arg.dropFirst("--user-data-dir=".count)) }
    }
    return (process.environment["CODEX_HOME"], (userData ?? process.environment["CODEX_ELECTRON_USER_DATA_PATH"]).flatMap {
        $0.isEmpty ? nil : $0
    })
}

func codexInstances() -> [[String: Any]] {
    NSWorkspace.shared.runningApplications.compactMap { app in
        guard app.bundleIdentifier == "com.openai.codex", !app.isTerminated, let bundle = app.bundleURL else { return nil }
        let profile = codexProcessProfile(app.processIdentifier)
        var result: [String: Any] = ["bundle": bundle.path]
        if let home = profile.home { result["home"] = home }
        if let userData = profile.userData { result["userData"] = userData }
        return result
    }
}

private func claudeProcessHome(_ pid: pid_t) -> String? {
    var executable = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
    guard proc_pidpath(pid, &executable, UInt32(executable.count)) > 0 else { return nil }
    let path = String(cString: executable)
    let file = URL(fileURLWithPath: path)
    let name = file.lastPathComponent
    let nativeCLI = name == "claude" || name == "claude-code"
        || (name.first?.isNumber == true && file.deletingLastPathComponent().path.hasSuffix("/claude/versions"))
    let nodeCLI = name == "node" || name == "nodejs" || name == "bun"
    guard nativeCLI || nodeCLI,
          let process = processArguments(pid, environmentKeys: ["CLAUDE_CONFIG_DIR", "ARTEMIO_MANAGED_CLAUDE"]),
          process.environment["ARTEMIO_MANAGED_CLAUDE"] != "1" else { return nil }
    if nodeCLI {
        guard process.args.count > 1 else { return nil }
        let script = process.args[1]
        let resolved = URL(fileURLWithPath: script).resolvingSymlinksInPath().path
        guard resolved.hasSuffix("/@anthropic-ai/claude-code/cli.js") else { return nil }
    }
    guard let home = process.environment["CLAUDE_CONFIG_DIR"] else {
        return URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".claude").path
    }
    if home.hasPrefix("/") { return home }
    var info = proc_vnodepathinfo()
    let size = MemoryLayout.size(ofValue: info)
    guard proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, Int32(size)) == size else { return nil }
    let cwd = withUnsafeBytes(of: &info.pvi_cdir.vip_path) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
    guard cwd.hasPrefix("/") else { return nil }
    return URL(fileURLWithPath: cwd, isDirectory: true).appendingPathComponent(home).standardizedFileURL.path
}

func claudeInstances() -> [[String: String]] {
    let size = proc_listpids(UInt32(PROC_UID_ONLY), getuid(), nil, 0)
    guard size > 0 else { return [] }
    var pids = [pid_t](repeating: 0, count: Int(size) / MemoryLayout<pid_t>.stride + 32)
    let used = pids.withUnsafeMutableBytes {
        proc_listpids(UInt32(PROC_UID_ONLY), getuid(), $0.baseAddress, Int32($0.count))
    }
    guard used > 0 else { return [] }
    let homes = Set(pids.prefix(Int(used) / MemoryLayout<pid_t>.stride).compactMap { $0 > 0 ? claudeProcessHome($0) : nil })
    return homes.sorted().map { ["home": $0] }
}
