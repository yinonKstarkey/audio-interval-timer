// Runs TimerSession in the iOS simulator and checks that it switches between mixing and
// ducking on schedule. It cannot show what other apps or a locked phone do.
//   see "Run the player in the simulator" in .github/workflows/apps.yml
import AVFoundation

let json = """
{"end": 8.6, "windows": [
  {"from": 1.5, "to": 3.5, "sounds": [{"t": 2, "beep": false}, {"t": 3, "beep": true}]},
  {"from": 6.5, "to": 8.5, "sounds": [{"t": 7, "beep": false}, {"t": 8, "beep": true}]}
]}
"""
let expected: [(ducking: Bool, at: Double)] = [(true, 1.5), (false, 3.5), (true, 6.5), (false, 8.5)]

let timer = TimerSession(plan: try JSONDecoder().decode(TimerSession.Plan.self, from: Data(json.utf8)))
var ducking = false
var changes: [(ducking: Bool, at: Double)] = []
var interrupted = false
timer.run()
let deadline = Date().addingTimeInterval(15)
while timer.status.state == .running, Date() < deadline {
    let status = timer.status
    interrupted = interrupted || status.interrupted
    let now = AVAudioSession.sharedInstance().categoryOptions.contains(.duckOthers)
    if now != ducking {
        ducking = now
        changes.append((now, status.elapsed))
    }
    RunLoop.current.run(until: Date().addingTimeInterval(0.01))
}
print("state \(timer.status.state), interrupted \(interrupted), changes \(changes)")
let latency = AVAudioSession.sharedInstance().outputLatency
let onTime = changes.count == expected.count && zip(changes, expected).allSatisfy {
    $0.ducking == $1.ducking && $0.at >= $1.at - 0.01 && $0.at <= $1.at + latency + 0.4
}
exit(timer.status.state == .done && !interrupted && onTime ? 0 : 1)
