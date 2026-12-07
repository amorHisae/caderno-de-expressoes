import AppKit
import UniformTypeIdentifiers

private struct Toolchain {
    let generator: URL
    let python: URL
    let gcloud: URL
    let environment: [String: String]

    init() throws {
        let fileManager = FileManager.default
        let prefixes = ["/opt/homebrew", "/usr/local"]
        let bins = prefixes.map { $0 + "/bin" } + ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = (bins + [environment["PATH"] ?? ""]).joined(separator: ":")
        environment["PYTHONUTF8"] = "1"
        environment["CLOUDSDK_CORE_DISABLE_PROMPTS"] = "1"

        // Finder does not inherit the Homebrew settings from an interactive shell.
        if environment["SSL_CERT_FILE"] == nil {
            let certificates = prefixes.map { $0 + "/etc/ca-certificates/cert.pem" }
            environment["SSL_CERT_FILE"] = certificates.first(where: fileManager.isReadableFile(atPath:))
        }
        func executable(_ name: String) throws -> URL {
            let searchPaths = environment["PATH", default: ""].split(separator: ":")
            for path in searchPaths {
                let candidate = URL(fileURLWithPath: String(path)).appendingPathComponent(name)
                if fileManager.isExecutableFile(atPath: candidate.path) { return candidate }
            }
            throw AudioError.message(name + " が見つかりません。前回の音声生成で使ったGoogle Cloud CLIとPythonがMacに入っているか確認してください。")
        }
        guard let generator = Bundle.main.url(forResource: "generate_audio_pack", withExtension: "py") else {
            throw AudioError.message("生成ツールが見つかりません。アプリをダウンロードし直してください。")
        }
        self.generator = generator
        self.python = try executable("python3")
        self.gcloud = try executable("gcloud")
        self.environment = environment
    }
}

private enum AudioError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

private func run(_ executable: URL, arguments: [String], environment: [String: String]) throws -> String {
    let process = Process()
    let pipe = Pipe()
    process.executableURL = executable
    process.arguments = arguments
    process.environment = environment
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = pipe
    process.standardError = pipe
    try process.run()
    let result = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        throw AudioError.message(result.isEmpty ? "処理に失敗しました。" : result)
    }
    return result
}

private final class AudioApp: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private let filename = NSTextField(wrappingLabelWithString: "CSVが選択されていません。")
    private let project = NSTextField(string: UserDefaults.standard.string(forKey: "project") ?? "caderno-audio-test")
    private let status = NSTextField(wrappingLabelWithString: "表現が入ったCSVを選択してください。")
    private let spinner = NSProgressIndicator()
    private lazy var chooseButton = NSButton(title: "CSVを選ぶ…", target: self, action: #selector(chooseCSV))
    private lazy var generateButton = NSButton(title: "音声を作成", target: self, action: #selector(generate))
    private lazy var loginButton = NSButton(title: "Googleにログイン…", target: self, action: #selector(login))
    private lazy var revealButton = NSButton(title: "Finderで表示", target: self, action: #selector(reveal))
    private lazy var shareButton = NSButton(title: "共有…", target: self, action: #selector(share))
    private var input: URL?
    private var output: URL?
    private var working = false
    private var sharingPicker: NSSharingServicePicker?

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 510, height: 355),
                          styleMask: [.titled, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "Caderno 音声作成"
        window.delegate = self
        window.center()

        let title = NSTextField(labelWithString: "音声付きファイルを作成")
        title.font = .systemFont(ofSize: 23, weight: .semibold)
        let voices = NSTextField(labelWithString: "ポルトガル語 Laomedeia  ／  日本語 Leda")
        voices.textColor = .secondaryLabelColor
        let projectLabel = NSTextField(labelWithString: "Google Cloud プロジェクト")
        project.setAccessibilityLabel("Google Cloud プロジェクト")
        project.placeholderString = "プロジェクトID"
        let fileRow = NSStackView(views: [chooseButton, filename])
        fileRow.spacing = 10
        filename.setContentHuggingPriority(.defaultLow, for: .horizontal)
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        status.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let statusRow = NSStackView(views: [spinner, status])
        statusRow.spacing = 8
        let actions = NSStackView(views: [generateButton, revealButton, shareButton])
        actions.spacing = 8
        generateButton.keyEquivalent = "\r"

        let stack = NSStackView(views: [title, voices, fileRow, projectLabel, project, actions, statusRow, loginButton])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.setCustomSpacing(6, after: projectLabel)
        stack.edgeInsets = NSEdgeInsets(top: 24, left: 24, bottom: 20, right: 24)
        window.contentView = stack
        for view in [fileRow, statusRow, project] {
            view.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -48).isActive = true
        }
        render()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if working { NSSound.beep() }
        return !working
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if working {
            NSSound.beep()
            return .terminateCancel
        }
        return .terminateNow
    }

    private func render() {
        chooseButton.isEnabled = !working
        generateButton.isEnabled = !working && input != nil
        project.isEnabled = !working
        loginButton.isEnabled = !working
        revealButton.isEnabled = !working && output != nil
        shareButton.isEnabled = !working && output != nil
        if working { spinner.startAnimation(nil) }
        else { spinner.stopAnimation(nil) }
    }

    @objc private func chooseCSV() {
        let picker = NSOpenPanel()
        picker.title = "学習用CSVを選ぶ"
        picker.allowedContentTypes = [.commaSeparatedText]
        picker.allowsMultipleSelection = false
        picker.canChooseDirectories = false
        picker.beginSheetModal(for: window) { [weak self] response in
            guard let self, response == .OK, let selected = picker.url else { return }
            self.input = selected
            self.output = nil
            self.filename.stringValue = selected.lastPathComponent
            self.status.stringValue = "「音声を作成」を押してください。"
            self.render()
        }
    }

    @objc private func generate() {
        guard !working, let input else { return }
        let projectID = project.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !projectID.isEmpty else {
            status.stringValue = "Google CloudのプロジェクトIDを入力してください。"
            return
        }
        UserDefaults.standard.set(projectID, forKey: "project")
        let destination = NSSavePanel()
        destination.title = "音声付きファイルの保存先"
        destination.allowedContentTypes = [.json]
        destination.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        destination.nameFieldStringValue = input.deletingPathExtension().lastPathComponent
            + "-" + formatter.string(from: Date()) + ".caderno.json"
        destination.beginSheetModal(for: window) { [weak self] response in
            guard let self, response == .OK, let file = destination.url else { return }
            self.output = nil
            self.perform(message: "Googleの音声を作成しています…") {
                let tools = try Toolchain()
                _ = try run(tools.python, arguments: [
                    tools.generator.path, input.path, file.path, "--google-project", projectID,
                ], environment: tools.environment)
                return "音声付きファイルを保存しました。"
            } success: {
                self.output = file
            }
        }
    }

    @objc private func login() {
        perform(message: "ブラウザでGoogleアカウントにログインしてください…") {
            let tools = try Toolchain()
            _ = try run(tools.gcloud, arguments: ["auth", "application-default", "login"],
                        environment: tools.environment)
            return "Googleにログインしました。"
        }
    }

    private func perform(message: String, operation: @escaping () throws -> String, success: (() -> Void)? = nil) {
        guard !working else { return }
        working = true
        status.stringValue = message
        render()
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try operation() }
            DispatchQueue.main.async {
                self.working = false
                switch result {
                case .success(let message):
                    self.status.stringValue = message
                    success?()
                case .failure(let error):
                    self.status.stringValue = "処理に失敗しました。"
                    let alert = NSAlert(error: error)
                    alert.beginSheetModal(for: self.window)
                }
                self.render()
            }
        }
    }

    @objc private func reveal() {
        if let output { NSWorkspace.shared.activateFileViewerSelecting([output]) }
    }

    @objc private func share() {
        if let output {
            let picker = NSSharingServicePicker(items: [output])
            sharingPicker = picker
            picker.show(relativeTo: shareButton.bounds, of: shareButton, preferredEdge: .minY)
        }
    }
}

let app = NSApplication.shared
private let delegate = AudioApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
