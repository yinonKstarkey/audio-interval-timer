import AVFoundation

/// Plays a plan from schedule.js (`buildPlan`).
///
/// iOS lowers other audio from the moment an audio session with `.duckOthers` is
/// activated until it is deactivated, so the session is switched at each window:
///
/// - between countdowns: mixing, playing a near-silent loop that keeps the app alive
///   behind the lock screen;
/// - during a countdown: ducking, with its sounds queued at exact host times.
///
/// Host time is one steady clock, so errors cannot add up over a session.
final class TimerSession {
    enum State: String { case running, paused, done }

    struct Plan: Decodable {
        struct Window: Decodable { let from, to: Double; let sounds: [Sound] }
        struct Sound: Decodable { let t: Double; let beep: Bool }
        let end: Double
        let windows: [Window]
    }

    private static let startDelay = 0.6 // time for the audio output to open
    private static let maxLate = 0.25 // later than this, a sound is dropped
    private static let tickInterval = 0.05
    private static let retryInterval = 1.0

    var onChange: (() -> Void)?

    private let plan: Plan
    private let queue = DispatchQueue(label: "timer-session", qos: .userInteractive)
    private let session = AVAudioSession.sharedInstance()
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let tick: AVAudioPCMBuffer
    private let beep: AVAudioPCMBuffer
    private let hum: AVAudioPCMBuffer

    // Everything below is only touched on `queue`.
    private var state = State.paused
    private var interrupted = false
    private var origin = 0.0
    private var position: Double // where the current run began, or the last one stopped
    private var window = 0
    private var ducked = false
    private var retryAt = 0.0
    private var timer: DispatchSourceTimer?

    init(plan: Plan) {
        self.plan = plan
        // A lead-in is the only thing that plays before zero.
        position = min(0, plan.windows.first?.sounds.first?.t ?? 0)
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
        tick = Self.tone(format, frequency: 880, seconds: 0.08, gain: 0.8)
        beep = Self.tone(format, frequency: 1320, seconds: 0.4, gain: 0.8)
        hum = Self.tone(format, frequency: 30, seconds: 1, gain: 0.0005)
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
    }

    var status: (state: State, elapsed: Double, interrupted: Bool) {
        queue.sync { (state, elapsed, interrupted) }
    }

    func run() {
        queue.sync {
            guard state == .paused else { return }
            origin = Self.now + Self.startDelay - position
            state = .running
            window = 0
            retryAt = 0
            advance()
            let timer = DispatchSource.makeTimerSource(flags: .strict, queue: queue)
            timer.schedule(deadline: .now(), repeating: Self.tickInterval, leeway: .milliseconds(5))
            timer.setEventHandler { [weak self] in self?.advance() }
            timer.resume()
            self.timer = timer
        }
    }

    func pause() {
        queue.sync {
            guard state == .running else { return }
            halt(.paused, at: elapsed)
        }
    }

    // MARK: - On `queue`

    private static var now: Double { AVAudioTime.seconds(forHostTime: mach_absolute_time()) }

    private var elapsed: Double {
        state == .running ? max(position, Self.now - origin) : position
    }

    private func advance() {
        let elapsed = Self.now - origin
        if elapsed >= plan.end {
            halt(.done, at: plan.end)
            onChange?()
            return
        }
        // Bluetooth plays late, so hold the window open until its last sound was heard.
        let latency = session.outputLatency
        while window < plan.windows.count, plan.windows[window].to + latency <= elapsed { window += 1 }
        let wanted = window < plan.windows.count && plan.windows[window].from <= elapsed

        // The engine also stops by itself: phone calls, headphones coming or going.
        guard wanted != ducked || !engine.isRunning, elapsed >= retryAt else { return }
        let wasInterrupted = interrupted
        do {
            try switchSession(ducking: wanted)
            ducked = wanted
            interrupted = false
            retryAt = 0
        } catch {
            NSLog("Timer audio unavailable: \(error)")
            interrupted = true
            retryAt = elapsed + Self.retryInterval
        }
        if interrupted != wasInterrupted { onChange?() }
    }

    private func switchSession(ducking: Bool) throws {
        silence()
        try session.setCategory(.playback, mode: .default, options: ducking ? .duckOthers : .mixWithOthers)
        try session.setActive(true)
        try engine.start()
        player.play()
        guard ducking else {
            player.scheduleBuffer(hum, at: nil, options: .loops)
            return
        }
        let latency = session.outputLatency
        let earliest = max(position, Self.now - origin - Self.maxLate)
        for sound in plan.windows[window].sounds where sound.t >= earliest {
            let hostTime = AVAudioTime.hostTime(forSeconds: origin + sound.t - latency)
            player.scheduleBuffer(sound.beep ? beep : tick, at: AVAudioTime(hostTime: hostTime))
        }
    }

    /// Ends playback and lets other audio return to full volume.
    private func silence() {
        player.stop()
        engine.stop()
        // Can report "busy" although it did deactivate, so its error says nothing useful.
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func halt(_ newState: State, at elapsed: Double) {
        timer?.cancel()
        timer = nil
        position = elapsed
        state = newState
        ducked = false
        interrupted = false
        silence()
    }

    private static func tone(_ format: AVAudioFormat, frequency: Double, seconds: Double, gain: Double) -> AVAudioPCMBuffer {
        let rate = format.sampleRate
        let count = Int(seconds * rate)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))!
        buffer.frameLength = AVAudioFrameCount(count)
        let data = buffer.floatChannelData![0]
        for i in 0..<count {
            let fade = min(1, Double(i) / (0.002 * rate), Double(count - i) / (0.02 * rate)) // no clicks
            data[i] = Float(gain * fade * sin(2 * .pi * frequency * Double(i) / rate))
        }
        return buffer
    }
}
