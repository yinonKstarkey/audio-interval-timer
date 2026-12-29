// Pure scheduling maths. Every time is in seconds from the session start (0);
// the optional lead-in occupies negative time. Nothing here accumulates: each
// beep is computed directly from its index.

export const LEAD_IN = 5;
export const BEEP_LENGTH = 0.4;
export const DUCK_LEAD = 0.5; // head start for other apps to fade down
export const DUCK_TAIL = 0.1;

/** Accepts "10", "10s", "1:30" and "1:02:03", separated by commas, spaces or new lines. */
export function parseTimestamps(text) {
  return text.split(/[\s,;]+/).filter(Boolean).map((token) => {
    if (!/^(\d+:){0,2}\d+(\.\d+)?s?$/.test(token)) throw new Error(`"${token}" is not a valid time.`);
    return token.replace('s', '').split(':').reduce((total, part) => total * 60 + Number(part), 0);
  });
}

/** Returns a clean copy of a configuration, or throws an Error with a user-facing message. */
export function validateConfig(c) {
  const inRange = (value, min, max, label) => {
    if (typeof value !== 'number' || !(value >= min && value <= max)) {
      throw new Error(`${label} must be between ${min} and ${max} seconds.`);
    }
    return value;
  };
  const config = {
    mode: c.mode,
    countdown: inRange(c.countdown, 0, 60, 'Countdown'),
    offset: inRange(c.offset, 0, 10, 'Early-beep offset'),
    leadIn: Boolean(c.leadIn),
  };
  if (!Number.isInteger(config.countdown)) throw new Error('Countdown must be a whole number of seconds.');
  let first;
  if (c.mode === 'fixed') {
    first = config.interval = inRange(c.interval, 1, 86400, 'Interval');
  } else if (c.mode === 'custom') {
    if (!Array.isArray(c.times) || !c.times.length) throw new Error('Enter at least one beep time.');
    c.times.forEach((t) => inRange(t, 0, 86400, 'Beep times'));
    config.times = [...new Set(c.times)].sort((a, b) => a - b);
    first = config.times[0];
  } else {
    throw new Error('Unknown timer mode.');
  }
  if (first <= config.offset) throw new Error('The first beep must be later than the early-beep offset.');
  return config;
}

/** Beep number `index` (from 0), or undefined after the last one. */
export function beepAt(config, index) {
  const scheduled = config.mode === 'fixed' ? (index + 1) * config.interval : config.times[index];
  return scheduled === undefined ? undefined : { index, scheduled, play: scheduled - config.offset };
}

/** First beep that plays strictly after `t`. */
export function nextBeep(config, t) {
  let index = config.mode === 'fixed' ? Math.max(0, Math.floor((t + config.offset) / config.interval) - 1) : 0;
  let beep = beepAt(config, index);
  while (beep && beep.play <= t) beep = beepAt(config, ++index);
  return beep;
}

/** Countdown tick times before a beep, minus any that would run into the previous sound. */
function ticksFor(config, beep) {
  const previous = beep.index > 0 ? beepAt(config, beep.index - 1).play : config.leadIn ? 0 : -BEEP_LENGTH;
  const ticks = [];
  for (let n = config.countdown; n >= 1; n--) {
    if (beep.play - n >= previous + BEEP_LENGTH) ticks.push(beep.play - n);
  }
  return ticks;
}

/** Every sound with from <= t < to, in order. */
export function eventsBetween(config, from, to) {
  const events = [];
  if (config.leadIn) {
    for (let n = LEAD_IN; n >= 1; n--) events.push({ t: -n, kind: 'tick' });
    events.push({ t: 0, kind: 'beep' });
  }
  let beep = nextBeep(config, from - 1e-6);
  while (beep) {
    const ticks = ticksFor(config, beep);
    if ((ticks[0] ?? beep.play) >= to) break;
    ticks.forEach((t) => events.push({ t, kind: 'tick' }));
    events.push({ t: beep.play, kind: 'beep' });
    beep = beepAt(config, beep.index + 1);
  }
  return events.filter((e) => e.t >= from && e.t < to);
}

/** True while other audio should be lowered: just before the countdown until just after the beep. */
export function shouldDuck(config, t) {
  const tail = BEEP_LENGTH + DUCK_TAIL;
  if (config.leadIn && t < tail) return true;
  const beep = nextBeep(config, t - tail);
  return Boolean(beep) && t >= (ticksFor(config, beep)[0] ?? beep.play) - DUCK_LEAD;
}

/** When a session ends by itself; fixed intervals run until stopped. */
export function endTime(config) {
  return config.mode === 'fixed' ? Infinity : config.times.at(-1) - config.offset + BEEP_LENGTH + 2 * DUCK_TAIL;
}

// shortcut: native sessions get their whole schedule up front, so fixed intervals
// stop after 12 h; send the plan in parts if anyone needs longer.
const PLAN_LIMIT = 12 * 3600;
const MIN_GAP = 1; // restoring other audio for less than this would only flutter

/** The whole session as data for the native players: when to lower other audio, and each sound. */
export function buildPlan(config) {
  const end = Math.min(endTime(config), PLAN_LIMIT);
  const windows = [];
  let open;
  for (const { t, kind } of eventsBetween(config, -LEAD_IN, end)) {
    if (!open) {
      const previous = windows.at(-1);
      if (previous && t - DUCK_LEAD - previous.to < MIN_GAP) open = previous;
      else windows.push(open = { from: t - DUCK_LEAD, to: end, sounds: [] });
    }
    open.sounds.push({ t, beep: kind === 'beep' });
    if (kind === 'beep') {
      open.to = t + BEEP_LENGTH + DUCK_TAIL;
      open = undefined;
    }
  }
  return { end, windows };
}
