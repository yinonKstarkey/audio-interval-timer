import Capacitor
import Foundation

/// Bridge between native-engine.js and `TimerSession`.
@objc(IntervalAudioPlugin)
final class IntervalAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "IntervalAudioPlugin"
    let jsName = "IntervalAudio"
    let pluginMethods: [CAPPluginMethod] = ["start", "pause", "resume", "stop", "status"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }

    // Static so that a session outlives a reload of the page.
    private static var session: TimerSession?
    private static var config: String?

    override func load() {
        Self.session?.onChange = { [weak self] in self?.sendChange() }
    }

    @objc func start(_ call: CAPPluginCall) {
        onMain(call) {
            let plan = try JSONDecoder().decode(TimerSession.Plan.self, from: Data(call.getString("plan", "").utf8))
            Self.session?.pause()
            let session = TimerSession(plan: plan)
            session.onChange = { [weak self] in self?.sendChange() }
            Self.session = session
            Self.config = call.getString("config")
            session.run()
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        onMain(call) { Self.session?.pause() }
    }

    @objc func resume(_ call: CAPPluginCall) {
        onMain(call) { Self.session?.run() }
    }

    @objc func stop(_ call: CAPPluginCall) {
        onMain(call) {
            Self.session?.pause()
            Self.session = nil
            Self.config = nil
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        onMain(call) {}
    }

    /// All session control happens on the main thread.
    private func onMain(_ call: CAPPluginCall, _ action: @escaping () throws -> Void) {
        DispatchQueue.main.async {
            do {
                try action()
                call.resolve(Self.status)
            } catch {
                call.reject("The timer could not start: \(error.localizedDescription)")
            }
        }
    }

    private func sendChange() {
        DispatchQueue.main.async { self.notifyListeners("change", data: Self.status) }
    }

    private static var status: [String: Any] {
        guard let session else { return ["state": "idle", "elapsed": 0] }
        let status = session.status
        return [
            "state": status.state.rawValue,
            "elapsed": status.elapsed,
            "interrupted": status.interrupted,
            "config": config ?? ""
        ]
    }
}
