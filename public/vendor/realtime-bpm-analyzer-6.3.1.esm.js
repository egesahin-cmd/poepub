/* realtime-bpm-analyzer 6.3.1, (c) David Lepaux, https://github.com/dlepaux/realtime-bpm-analyzer
   Licensed under the Apache License 2.0: see realtime-bpm-analyzer-LICENSE.md beside this file.
   Below this comment is the npm package's dist/node.mjs, unchanged: the build that takes plain samples
   (analyzeChannelData), which is what js/sampler-worker.js has. Nothing in it is specific to Node.
   SHA-256 of dist/node.mjs: 9232807f7ee22d9b6e28f69ed520b52a1dcf155ffced763eb49f388c04f063ea */
// src/core/consts.ts
var startThreshold = 0.95;
var minValidThreshold = 0.2;
var minPeaks = 15;
var requiredPeaks = minPeaks + 1;
var thresholdStep = 0.05;
var levelPercentile = 98;
var silenceFloor = 31622776601683794e-20;
var lowpassFrequency = 200;
var lowpassQ = 1;
var minBpmRange = 90;
var maxBpmRange = 180;
var maxTempoRangeBpm = 2 ** 31 - 1;
var peakSkipDuration = 0.25;
var peaksMinSampleRate = 2;
var tempogramMinSampleRate = 122.97509238026915;
var maxIntervalComparisons = 10;

// src/core/lowpass.ts
var settingNames = /* @__PURE__ */ new Set(["frequency", "q"]);
var refusedSettings = /* @__PURE__ */ new Map([
  ["frequencyValue", "was removed in v6: use frequency"],
  ["qualityValue", "was removed in v6: use q"],
  ["Q", "is the DOM's spelling: use q"],
  ["detune", "is the DOM's, and has no equivalent here: fold it into frequency (frequency \xD7 2^(detune/1200))"],
  ["type", "is the DOM's: this filter is always a lowpass, so drop it"],
  ["gain", "is the DOM's: a lowpass has no gain, so drop it"]
]);
var unknownSetting = "is unknown: the settings are frequency and q";
var qMin = -758;
var qMax = 770;
function kindOf(value) {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  const type = typeof value;
  return `${/^[aeiou]/.test(type) ? "an" : "a"} ${type}`;
}
function settingsObject(options) {
  if (options === void 0 || options === null) {
    return {};
  }
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError(`The lowpass settings are an object with frequency and q, not ${kindOf(options)}.`);
  }
  return options;
}
function finiteSetting(name, value, fallback) {
  if (value === void 0) {
    return fallback;
  }
  if (typeof value !== "number") {
    throw new TypeError(`The lowpass setting ${name} is ${kindOf(value)}: it must be a finite number.`);
  }
  if (!Number.isFinite(value)) {
    throw new RangeError(`The lowpass setting ${name} ${value} is not a finite number.`);
  }
  return value;
}
function resolveLowpass(options, sampleRate) {
  const settings = settingsObject(options);
  const refused = Object.keys(settings).find((key) => !settingNames.has(key));
  if (refused !== void 0) {
    throw new TypeError(`The lowpass setting ${refused} ${refusedSettings.get(refused) ?? unknownSetting}.`);
  }
  const frequency = finiteSetting("frequency", settings.frequency, lowpassFrequency);
  const q = finiteSetting("q", settings.q, lowpassQ);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`Invalid sample rate: ${sampleRate}. Sample rate must be positive.`);
  }
  const nyquist = sampleRate / 2;
  const stored = Math.fround(frequency);
  if (!(stored > 0 && stored < nyquist)) {
    const asStored = frequency > 0 && frequency < nyquist ? ` (${stored} as the 32-bit float Web Audio stores)` : "";
    throw new RangeError(`The lowpass setting frequency ${frequency}${asStored} is out of range: at a sample rate of ${sampleRate} Hz, it must be above 0 and below ${nyquist} Hz.`);
  }
  if (q < qMin || q > qMax) {
    throw new RangeError(`The lowpass setting q ${q} is out of range: it must be from ${qMin} to ${qMax} dB.`);
  }
  return { frequency, q };
}
function lowpassCoefficients(frequency, q, sampleRate) {
  const w0 = Math.PI * (frequency / (sampleRate / 2));
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * 10 ** (q / 20));
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW0) / 2 / a0,
    b1: (1 - cosW0) / a0,
    b2: (1 - cosW0) / 2 / a0,
    a1: -2 * cosW0 / a0,
    a2: (1 - alpha) / a0
  };
}
function applyLowpass(channelData, sampleRate, options) {
  const { frequency, q } = resolveLowpass(options, sampleRate);
  const { b0, b1, b2, a1, a2 } = lowpassCoefficients(frequency, q, sampleRate);
  const output = new Float32Array(channelData.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < channelData.length; i += 1) {
    const x0 = channelData[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

// src/contract/types.ts
var PROTOCOL = Object.freeze({ major: 1, minor: 0 });
var RELATION_TOLERANCE = 0.02;
var HYSTERESIS = Object.freeze({
  lockBand: 0.02,
  lockAfterSeconds: 8,
  unlockBand: 0.04,
  unlockAfterSeconds: 2,
  pulseLostAfterSeconds: 2
});

// src/contract/transitions.ts
var active = ["listening", "settling", "locked"];
var TRANSITIONS = [
  { from: "listening", to: "settling", reason: "first-reading", source: "engine" },
  { from: "settling", to: "locked", reason: "locked", source: "engine" },
  { from: "locked", to: "settling", reason: "unlocked", source: "engine" },
  ...["pulse-lost", "audio-lost", "tempo-changed"].flatMap((reason) => [
    { from: "settling", to: "listening", reason, source: "engine" },
    { from: "locked", to: "listening", reason, source: "engine" }
  ]),
  { from: "listening", to: "listening", reason: "audio-lost", source: "engine" },
  ...active.map((from) => ({ from, to: "listening", reason: "reset", source: "caller" })),
  ...active.map((from) => ({ from, to: "stopped", reason: "stopped", source: "caller" })),
  ...active.map((from) => ({ from, to: "stopped", reason: "failed", source: "fault" }))
];
function relationTo(top, bpm) {
  const near = (target) => Math.abs(bpm - target) <= target * RELATION_TOLERANCE;
  if (near(top / 2)) {
    return "half";
  }
  return near(top * 2) ? "double" : "other";
}

// src/core/calibration.ts
var MEASURED_TEMPO_RANGE = Object.freeze({ min: 90, max: 180 });
function bandOf(bpm) {
  if (bpm < 140) {
    return "from90";
  }
  return bpm < 165 ? "from140" : "from165";
}
var CALIBRATION = Object.freeze({
  tempogram: {
    all: [
      [0.028638, 0.20051],
      [0.055144, 0.372585],
      [0.097521, 0.575647],
      [0.149595, 0.635569],
      [0.20161, 0.690485],
      [0.249703, 0.72767],
      [0.295928, 0.762304],
      [0.341343, 0.765585],
      [0.385679, 0.799125],
      [0.429153, 0.835641],
      [0.470513, 0.845789],
      [0.511768, 0.869486],
      [0.553363, 0.884798],
      [0.595264, 0.895735],
      [0.638504, 0.910317],
      [0.681735, 0.915421],
      [0.725551, 0.919825],
      [0.772671, 0.936566],
      [0.825921, 0.944951],
      [0.89822, 0.951513]
    ],
    bands: {
      from140: [
        [0.033034, 0.33474],
        [0.070347, 0.6],
        [0.119277, 0.732771],
        [0.172728, 0.746835],
        [0.221609, 0.808451],
        [0.267829, 0.831224],
        [0.314113, 0.845288],
        [0.356172, 0.871921],
        [0.396377, 0.871921],
        [0.434812, 0.907042],
        [0.471061, 0.931083],
        [0.505789, 0.939479],
        [0.542801, 0.939479],
        [0.584486, 0.947257],
        [0.624045, 0.947257],
        [0.663255, 0.960563],
        [0.705149, 0.964838],
        [0.749939, 0.964838],
        [0.800818, 0.971147],
        [0.875589, 0.971147]
      ],
      from165: [
        [0.025208, 0.107843],
        [0.03957, 0.230392],
        [0.060399, 0.323529],
        [0.092567, 0.338235],
        [0.135659, 0.367647],
        [0.181557, 0.5],
        [0.223155, 0.5],
        [0.257036, 0.5],
        [0.290288, 0.5],
        [0.323952, 0.5],
        [0.358273, 0.519608],
        [0.396653, 0.607843],
        [0.434505, 0.644608],
        [0.473727, 0.644608],
        [0.518908, 0.671569],
        [0.562945, 0.720588],
        [0.60891, 0.735294],
        [0.668028, 0.77451],
        [0.745682, 0.872549],
        [0.853984, 0.872549]
      ]
    }
  },
  peaks: {
    all: [
      [0.049989, 0.185357],
      [0.063145, 0.222892],
      [0.072474, 0.267501],
      [0.08232, 0.352641],
      [0.093329, 0.44393],
      [0.105524, 0.544738],
      [0.116928, 0.613531],
      [0.130731, 0.671918],
      [0.145092, 0.692771],
      [0.161133, 0.753012],
      [0.177844, 0.798795],
      [0.19531, 0.81696],
      [0.214063, 0.830862],
      [0.233928, 0.855355],
      [0.257586, 0.890176],
      [0.283525, 0.914041],
      [0.315376, 0.914041],
      [0.349677, 0.923077],
      [0.402366, 0.952028],
      [0.460666, 0.952028]
    ],
    bands: {
      from90: [
        [0.050458, 0.131043],
        [0.06287, 0.155952],
        [0.071476, 0.21056],
        [0.080422, 0.259707],
        [0.090315, 0.323791],
        [0.102045, 0.446849],
        [0.114534, 0.545165],
        [0.127676, 0.612985],
        [0.142688, 0.650763],
        [0.159642, 0.708015],
        [0.17782, 0.786123],
        [0.195999, 0.81743],
        [0.215531, 0.839593],
        [0.236985, 0.87341],
        [0.261563, 0.900064],
        [0.288806, 0.928731],
        [0.322089, 0.928731],
        [0.357312, 0.942748],
        [0.410527, 0.95226],
        [0.463758, 0.95229]
      ],
      from140: [
        [0.049556, 0.37037],
        [0.06546, 0.537118],
        [0.07873, 0.636166],
        [0.092901, 0.775599],
        [0.104952, 0.801743],
        [0.115942, 0.846783],
        [0.129333, 0.846783],
        [0.141899, 0.846783],
        [0.15554, 0.846783],
        [0.168455, 0.893636],
        [0.183293, 0.893636],
        [0.199214, 0.893636],
        [0.215719, 0.893636],
        [0.233491, 0.893636],
        [0.253891, 0.924796],
        [0.276331, 0.924796],
        [0.304078, 0.924796],
        [0.333819, 0.924796],
        [0.380988, 0.954148],
        [0.449856, 0.980392]
      ],
      from165: [
        [0.046601, 0.21875],
        [0.059947, 0.275591],
        [0.070681, 0.275591],
        [0.080616, 0.421875],
        [0.09109, 0.4375],
        [0.102163, 0.468504],
        [0.111915, 0.468504],
        [0.122919, 0.476562],
        [0.134567, 0.561659],
        [0.146673, 0.561659],
        [0.160881, 0.561659],
        [0.17397, 0.561659],
        [0.189685, 0.561659],
        [0.207642, 0.561659],
        [0.225608, 0.561659],
        [0.247324, 0.609375],
        [0.277984, 0.670588],
        [0.313866, 0.670588],
        [0.36136, 0.779528],
        [0.439176, 0.804688]
      ]
    }
  }
});
function read(table, raw) {
  const first = table[0];
  if (raw <= first[0]) {
    return first[1];
  }
  for (let i = 1; i < table.length; i += 1) {
    const [x1, y1] = table[i];
    if (raw <= x1) {
      const [x0, y0] = table[i - 1];
      return y0 + (y1 - y0) * (raw - x0) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}
function isMeasuredTempoRange(tempoRange) {
  return tempoRange.min === MEASURED_TEMPO_RANGE.min && tempoRange.max === MEASURED_TEMPO_RANGE.max;
}
function calibrate(engine, raw, bpm, tempoRange) {
  if (!isMeasuredTempoRange(tempoRange)) {
    return null;
  }
  if (!(bpm >= MEASURED_TEMPO_RANGE.min && bpm <= MEASURED_TEMPO_RANGE.max)) {
    return null;
  }
  const mapping = CALIBRATION[engine];
  const score = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  return read(mapping.bands[bandOf(bpm)] ?? mapping.all, score);
}

// src/core/utils.ts
var thresholdDecimals = 1e9;
function thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2) {
  const rungs = [];
  const maxRungs = Math.max(1, Math.ceil(startThreshold2 / thresholdStep2));
  for (let n = 1; n <= maxRungs; n++) {
    const threshold = Math.round((startThreshold2 - n * thresholdStep2) * thresholdDecimals) / thresholdDecimals;
    rungs.push(threshold);
    if (threshold <= minValidThreshold2) {
      break;
    }
  }
  return rungs;
}
async function descendingOverThresholds(onThreshold, minValidThreshold2 = minValidThreshold, startThreshold2 = startThreshold, thresholdStep2 = thresholdStep) {
  for (const threshold of thresholdLadder(minValidThreshold2, startThreshold2, thresholdStep2)) {
    const shouldExit = await onThreshold(threshold);
    if (shouldExit) {
      break;
    }
  }
}
function computeIndexesToSkip(durationSeconds, sampleRate) {
  return Math.round(durationSeconds * sampleRate);
}

// src/core/tempo.ts
function getTopCandidates(candidates, length = 5) {
  return candidates.sort((a, b) => b.count - a.count).slice(0, length);
}
function identifyIntervals(peaks) {
  const intervals = [];
  for (let n = 0; n < peaks.length; n++) {
    for (let i = 1; i < maxIntervalComparisons; i++) {
      const peakIndex = n + i;
      if (peakIndex >= peaks.length) {
        break;
      }
      const interval = peaks[peakIndex] - peaks[n];
      const foundInterval = intervals.find(
        (intervalCount) => intervalCount.interval === interval
      );
      if (foundInterval) {
        const index = intervals.indexOf(foundInterval);
        intervals[index] = {
          interval: foundInterval.interval,
          count: foundInterval.count + 1
        };
      } else {
        intervals.push({
          interval,
          count: 1
        });
      }
    }
  }
  return intervals;
}
var tempoRangeKeys = Object.freeze(["min", "max"]);
function resolveTempoRange(tempoRange) {
  if (tempoRange === void 0) {
    return { min: minBpmRange, max: maxBpmRange };
  }
  const allowed = tempoRangeKeys;
  const refused = typeof tempoRange === "object" && tempoRange !== null && !Array.isArray(tempoRange) ? Object.keys(tempoRange).find((key) => !allowed.includes(key)) : void 0;
  if (refused !== void 0) {
    throw new TypeError(`Invalid tempoRange: it takes only ${tempoRangeKeys.join(" and ")}, not ${refused}.`);
  }
  const min = tempoRange?.min;
  const max = tempoRange?.max;
  const isPositiveFinite = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
  if (!isPositiveFinite(min) || !isPositiveFinite(max)) {
    throw new RangeError(
      `Invalid tempoRange: min and max must be positive finite numbers (got min=${String(min)}, max=${String(max)}).`
    );
  }
  if (max < min * 2) {
    throw new RangeError(
      `Invalid tempoRange: max (${max}) must be at least twice min (${min}) so that every tempo has an octave inside the range.`
    );
  }
  if (max > maxTempoRangeBpm) {
    throw new RangeError(`Invalid tempoRange: max (${max}) must be at most ${maxTempoRangeBpm} BPM.`);
  }
  if (!Number.isFinite(max / min)) {
    throw new RangeError(`Invalid tempoRange: max / min (${max} / ${min}) is too large, past the largest finite number.`);
  }
  return { min, max };
}
function groupByTempo({
  audioSampleRate,
  intervalCounts,
  tempoRange
}) {
  const { min, max } = resolveTempoRange(tempoRange);
  const groups = /* @__PURE__ */ new Map();
  const acrossEdge = /* @__PURE__ */ new Map();
  for (const intervalCount of intervalCounts) {
    if (intervalCount.interval === 0) {
      continue;
    }
    let foldedTempo = 60 / (Math.abs(intervalCount.interval) / audioSampleRate);
    while (foldedTempo < min) {
      foldedTempo *= 2;
    }
    while (foldedTempo > max) {
      foldedTempo /= 2;
    }
    addVote(groups, foldedTempo, intervalCount.count);
    if (foldedTempo * 2 > max) {
      addVote(acrossEdge, foldedTempo * 2, intervalCount.count);
    }
    if (foldedTempo / 2 < min) {
      addVote(acrossEdge, foldedTempo / 2, intervalCount.count);
    }
  }
  return withConfidence(groups, acrossEdge);
}
function addVote(groups, tempo, count) {
  const key = Math.round(tempo);
  const votes = groups.get(key) ?? { count: 0, weightedSum: 0 };
  groups.set(key, { count: votes.count + count, weightedSum: votes.weightedSum + count * tempo });
}
function withConfidence(groups, acrossEdge) {
  let totalVotes = 0;
  for (const { count } of groups.values()) {
    totalVotes += count;
  }
  return [...groups].map(([tempo, { count }]) => {
    const keys = [tempo - 1, tempo, tempo + 1];
    const window = keys.map((key) => groups.get(key));
    const support = window.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);
    const folded = [...window, ...keys.map((key) => acrossEdge.get(key))];
    const foldedSupport = folded.reduce((sum, votes) => sum + (votes?.count ?? 0), 0);
    const weightedSum = folded.reduce((sum, votes) => sum + (votes?.weightedSum ?? 0), 0);
    return {
      tempo,
      // A group of zero-count votes has no mean: its whole BPM is all there is
      exact: foldedSupport > 0 ? weightedSum / foldedSupport : tempo,
      count,
      confidence: totalVotes > 0 ? support / totalVotes : 0
    };
  });
}

// src/core/tempogram.ts
var defaultTempogramTuning = {
  frameRate: 100,
  bands: [30, 200, 500, 1500, 4e3, 1e4],
  compression: 1e3,
  localMeanSeconds: 0.5,
  windowSeconds: 8,
  warmupSeconds: 4,
  updateSeconds: 0.5,
  combBeats: 4,
  halfLifeSeconds: 16,
  halfBeatPenalty: 0,
  thirdBeatPenalty: 0.3,
  priorBpm: 80,
  priorOctaves: 1.7,
  // The contract's lock band and dwell time: the tempogram's stable rule is what they were taken from
  stableSeconds: HYSTERESIS.lockAfterSeconds,
  stableAgreement: 0.8,
  stableTolerance: HYSTERESIS.lockBand,
  stableSalience: 0.15,
  stableMargin: 1.25,
  readingSalience: 0.02
};
var defaultTempogramRange = { min: 90, max: 180 };
var gridRatio = 1.01;
var loudnessDecay = 0.9995;
var minimumLoudness = 0.05;
var smoothingWeights = [1 / 9, 2 / 9, 3 / 9, 2 / 9, 1 / 9];
var maxCandidates = 5;
function createFft(size) {
  const cosines = new Float64Array(size / 2);
  const sines = new Float64Array(size / 2);
  const reversed = new Uint32Array(size);
  const bits = Math.log2(size);
  for (let i = 0; i < size / 2; i += 1) {
    cosines[i] = Math.cos(2 * Math.PI * i / size);
    sines[i] = -Math.sin(2 * Math.PI * i / size);
  }
  for (let i = 0; i < size; i += 1) {
    let value = 0;
    for (let bit = 0; bit < bits; bit += 1) {
      value = value << 1 | i >> bit & 1;
    }
    reversed[i] = value;
  }
  return function fft(re, im) {
    for (let i = 0; i < size; i += 1) {
      const j = reversed[i];
      if (j > i) {
        const swapped = re[i];
        re[i] = re[j];
        re[j] = swapped;
        const swappedIm = im[i];
        im[i] = im[j];
        im[j] = swappedIm;
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half);
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k += 1) {
          const a = start + k;
          const b = a + half;
          const wr = cosines[k * step];
          const wi = sines[k * step];
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}
function tempogramFftSize(sampleRate) {
  return 2 ** Math.round(Math.log2(0.023 * sampleRate));
}
function assertTempogramSampleRate(sampleRate) {
  if (!Number.isFinite(sampleRate) || !(sampleRate >= tempogramMinSampleRate)) {
    throw new RangeError(
      `Invalid sample rate: ${sampleRate}. The tempogram needs at least ${tempogramMinSampleRate} Hz, the lowest rate at which its FFT has a bin above DC.`
    );
  }
}
function createOnsetStage(sampleRate, frameRate, tuning) {
  const fftSize = tempogramFftSize(sampleRate);
  const bins = fftSize / 2;
  const fft = createFft(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const previousLog = new Float64Array(bins);
  const nyquist = sampleRate / 2;
  const edges = tuning.bands.map((hz) => Math.min(bins, Math.max(1, Math.round(hz / nyquist * bins))));
  const bandCount = edges.length - 1;
  const localMeans = new Float64Array(bandCount);
  const meanStep = 1 / (tuning.localMeanSeconds * frameRate);
  let loudness = minimumLoudness;
  let hasPrevious = false;
  function frame() {
    im.fill(0);
    fft(re, im);
    let peak = 0;
    let total = 0;
    for (let bin = 1; bin < bins; bin += 1) {
      const power = re[bin] * re[bin] + im[bin] * im[bin];
      re[bin] = power;
      peak = power > peak ? power : peak;
      total += power;
    }
    if (!Number.isFinite(total)) {
      return 0;
    }
    loudness = Math.max(Math.sqrt(peak), loudness * loudnessDecay, minimumLoudness);
    const scale = tuning.compression / loudness;
    let strength = 0;
    for (let band = 0; band < bandCount; band += 1) {
      const first = edges[band];
      const end = edges[band + 1];
      let flux = 0;
      for (let bin = first; bin < end; bin += 1) {
        const logarithm = Math.log(1 + scale * Math.sqrt(re[bin]));
        const rise = logarithm - previousLog[bin];
        previousLog[bin] = logarithm;
        flux += rise > 0 ? rise : 0;
      }
      flux /= Math.max(1, end - first);
      localMeans[band] += meanStep * (flux - localMeans[band]);
      const novelty = flux - localMeans[band];
      strength += novelty > 0 ? novelty : 0;
    }
    if (!hasPrevious) {
      hasPrevious = true;
      return 0;
    }
    return strength;
  }
  function reset() {
    previousLog.fill(0);
    localMeans.fill(0);
    loudness = minimumLoudness;
    hasPrevious = false;
  }
  return { frame, re, fftSize, reset };
}
function createTempoGrid(range, frameRate, tuning) {
  const size = Math.floor(Math.log(range.max / range.min) / Math.log(gridRatio)) + 1;
  const harmonics = tuning.combBeats;
  const tempos = new Float64Array(size);
  const prior = new Float64Array(size);
  const lags = new Float64Array(size * harmonics);
  const windowFrames = Math.round(tuning.windowSeconds * frameRate);
  let maxLag = 0;
  for (let i = 0; i < size; i += 1) {
    const tempo = range.min * gridRatio ** i;
    tempos[i] = tempo;
    prior[i] = Math.exp(-0.5 * (Math.log2(tempo / tuning.priorBpm) / tuning.priorOctaves) ** 2);
    for (let k = 0; k < harmonics; k += 1) {
      const lag = (k + 1) * 60 * frameRate / tempo;
      lags[i * harmonics + k] = lag;
      maxLag = lag < windowFrames - 1 && lag > maxLag ? lag : maxLag;
    }
  }
  return { tempos, prior, lags, harmonics, maxLag: Math.ceil(maxLag) + 1 };
}
function isLocalPeak(values, i) {
  const left = i > 0 ? values[i - 1] : Number.NEGATIVE_INFINITY;
  const right = i < values.length - 1 ? values[i + 1] : Number.NEGATIVE_INFINITY;
  return values[i] > 0 && values[i] >= left && values[i] >= right;
}
function createTempogramDetector({
  sampleRate,
  tempoRange,
  tuning: overrides
}) {
  assertTempogramSampleRate(sampleRate);
  const tuning = { ...defaultTempogramTuning, ...overrides };
  const hop = Math.round(sampleRate / tuning.frameRate);
  const frameRate = sampleRate / hop;
  const onset = createOnsetStage(sampleRate, frameRate, tuning);
  const grid = createTempoGrid(tempoRange ?? defaultTempogramRange, frameRate, tuning);
  const { fftSize } = onset;
  const hann = Float64Array.from({ length: fftSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / fftSize));
  const samplesRing = new Float32Array(fftSize);
  const windowFrames = Math.round(tuning.windowSeconds * frameRate);
  const ossRing = new Float32Array(2 * windowFrames);
  const recent = new Float64Array(smoothingWeights.length);
  const centred = new Float64Array(windowFrames);
  const autocorrelation = new Float64Array(grid.maxLag + 1);
  const salience = new Float64Array(grid.tempos.length);
  const accumulated = new Float64Array(grid.tempos.length);
  const ranking = new Float64Array(grid.tempos.length);
  const updateFrames = Math.max(1, Math.round(tuning.updateSeconds * frameRate));
  const warmupFrames = Math.round(tuning.warmupSeconds * frameRate);
  const memory = 0.5 ** (tuning.updateSeconds / tuning.halfLifeSeconds);
  const agreementFrames = Math.max(1, Math.round(tuning.stableSeconds / tuning.updateSeconds));
  const frameTempos = new Float64Array(agreementFrames);
  let samplesWritten = 0;
  let sinceHop = 0;
  let frames = 0;
  let accumulatedWeight = 0;
  let tempogramFrames = 0;
  let stableTempo = 0;
  function computeOnsetStrength() {
    const { re } = onset;
    const position = samplesWritten % fftSize;
    for (let i = 0; i < fftSize; i += 1) {
      re[i] = samplesRing[(position + i) % fftSize] * hann[i];
    }
    return onset.frame();
  }
  function ingest(onsetStrength) {
    recent[frames % recent.length] = onsetStrength;
    let strength = 0;
    for (let i = 0; i < recent.length; i += 1) {
      strength += recent[(frames + recent.length - i) % recent.length] * smoothingWeights[i];
    }
    const slot = frames % windowFrames;
    ossRing[slot] = strength;
    ossRing[slot + windowFrames] = strength;
    frames += 1;
    return frames >= warmupFrames && (frames - warmupFrames) % updateFrames === 0 ? tempogramFrame() : null;
  }
  function correlationAt(lag) {
    const low = Math.floor(lag);
    return autocorrelation[low] + (lag - low) * (autocorrelation[low + 1] - autocorrelation[low]);
  }
  function computeSalience() {
    const length = Math.min(frames, windowFrames);
    const first = frames <= windowFrames ? 0 : frames % windowFrames;
    let mean = 0;
    for (let i = 0; i < length; i += 1) {
      mean += ossRing[first + i];
    }
    mean /= length;
    for (let i = 0; i < length; i += 1) {
      centred[i] = ossRing[first + i] - mean;
    }
    const lagEnd = Math.min(grid.maxLag, length - 1);
    for (let lag = 0; lag <= lagEnd; lag += 1) {
      let sum = 0;
      for (let i = lag; i < length; i += 1) {
        sum += centred[i] * centred[i - lag];
      }
      autocorrelation[lag] = sum * length / (length - lag);
    }
    const energy = autocorrelation[0];
    if (energy < 1e-12) {
      return false;
    }
    const { lags, harmonics } = grid;
    for (let i = 0; i < salience.length; i += 1) {
      let sum = 0;
      let weight = 0;
      for (let k = 0; k < harmonics; k += 1) {
        const lag = lags[i * harmonics + k];
        if (lag >= lagEnd) {
          break;
        }
        sum += correlationAt(lag);
        weight += 1;
      }
      const comb = weight > 0 ? sum / (weight * energy) : 0;
      const beat = lags[i * harmonics];
      const between = tuning.halfBeatPenalty * correlationAt(beat / 2) + tuning.thirdBeatPenalty * correlationAt(beat / 3);
      salience[i] = comb - (between > 0 ? between : 0) / energy;
    }
    return true;
  }
  function bestOf(values) {
    let best = -1;
    let bestValue = 0;
    for (let i = 0; i < values.length; i += 1) {
      const value = values[i] * grid.prior[i];
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    return best;
  }
  function accumulate() {
    accumulatedWeight = accumulatedWeight * memory + 1;
    for (let i = 0; i < accumulated.length; i += 1) {
      const positive = salience[i] > 0 ? salience[i] : 0;
      accumulated[i] = accumulated[i] * memory + positive;
      ranking[i] = accumulated[i] / accumulatedWeight * grid.prior[i];
    }
  }
  function refinedTempo(i) {
    if (i === 0 || i === ranking.length - 1) {
      return grid.tempos[i];
    }
    const denominator = ranking[i - 1] - 2 * ranking[i] + ranking[i + 1];
    const offset = denominator === 0 ? 0 : 0.5 * (ranking[i - 1] - ranking[i + 1]) / denominator;
    return grid.tempos[i] * gridRatio ** offset;
  }
  function collectCandidates() {
    const peaks = [];
    for (let i = 0; i < ranking.length; i += 1) {
      if (isLocalPeak(ranking, i)) {
        peaks.push(i);
      }
    }
    return peaks.sort((a, b) => ranking[b] - ranking[a]).slice(0, maxCandidates).map((i) => ({
      tempo: Math.round(refinedTempo(i)),
      exact: refinedTempo(i),
      count: Math.round(ranking[i] * 1e3),
      confidence: Math.min(1, accumulated[i] / accumulatedWeight)
    })).filter((candidate) => candidate.confidence >= tuning.readingSalience);
  }
  function agreesOverTime(tempo) {
    if (tempogramFrames < agreementFrames) {
      return false;
    }
    let agreeing = 0;
    for (let i = 0; i < agreementFrames; i += 1) {
      agreeing += Math.abs(frameTempos[i] - tempo) <= tuning.stableTolerance * tempo ? 1 : 0;
    }
    return agreeing >= tuning.stableAgreement * agreementFrames;
  }
  function tempogramFrame() {
    if (!computeSalience()) {
      frameTempos[tempogramFrames % agreementFrames] = 0;
      tempogramFrames += 1;
      stableTempo = 0;
      return { candidates: [], isStable: false, isNewlyStable: false, frameTempo: 0, leads: false };
    }
    const frameBest = bestOf(salience);
    const frameTempo = frameBest < 0 ? 0 : grid.tempos[frameBest];
    frameTempos[tempogramFrames % agreementFrames] = frameTempo;
    tempogramFrames += 1;
    accumulate();
    const candidates = collectCandidates();
    const top = candidates[0];
    const rival = candidates[1];
    const leads = top !== void 0 && top.confidence >= tuning.stableSalience && (rival === void 0 || top.count >= tuning.stableMargin * rival.count);
    const isStable = leads && agreesOverTime(top.tempo);
    const isSameTempo = isStable && Math.abs(top.tempo - stableTempo) <= tuning.stableTolerance * top.tempo;
    const isNewlyStable = isStable && !isSameTempo;
    if (isNewlyStable) {
      stableTempo = top.tempo;
    }
    return { candidates, isStable, isNewlyStable, frameTempo, leads };
  }
  function process(samples) {
    let reading = null;
    for (let i = 0; i < samples.length; i += 1) {
      samplesRing[samplesWritten % fftSize] = samples[i];
      samplesWritten += 1;
      sinceHop += 1;
      if (sinceHop === hop) {
        sinceHop = 0;
        const next = ingest(computeOnsetStrength());
        if (next) {
          reading = reading?.isNewlyStable ? { ...next, isNewlyStable: true } : next;
        }
      }
    }
    return reading;
  }
  function onsetCurve(samples) {
    const curve = new Float32Array(Math.floor(samples.length / hop));
    for (let i = 0; i < samples.length; i += 1) {
      samplesRing[samplesWritten % fftSize] = samples[i];
      samplesWritten += 1;
      if (samplesWritten % hop === 0) {
        curve[samplesWritten / hop - 1] = computeOnsetStrength();
      }
    }
    return curve;
  }
  function reset() {
    onset.reset();
    samplesRing.fill(0);
    ossRing.fill(0);
    recent.fill(0);
    accumulated.fill(0);
    frameTempos.fill(0);
    samplesWritten = 0;
    sinceHop = 0;
    frames = 0;
    accumulatedWeight = 0;
    tempogramFrames = 0;
    stableTempo = 0;
  }
  return {
    candidates: collectCandidates,
    process,
    ingest,
    onsetCurve,
    progress: () => Math.min(1, frames / warmupFrames),
    reset
  };
}
var shortestRecordingSeconds = 1.5;
function detectTempogram(channelData, sampleRate, tempoRange) {
  const range = resolveTempoRange(tempoRange);
  const { frameRate, warmupSeconds } = defaultTempogramTuning;
  assertTempogramSampleRate(sampleRate);
  const seconds = channelData.length / sampleRate;
  if (seconds < shortestRecordingSeconds) {
    return [];
  }
  const detector = createTempogramDetector({
    sampleRate,
    tempoRange: range,
    tuning: {
      halfLifeSeconds: Number.POSITIVE_INFINITY,
      // A frame short of the end: rounding must not ask for more frames than the file holds
      warmupSeconds: Math.min(warmupSeconds, seconds - 1 / frameRate)
    }
  });
  detector.process(channelData);
  return detector.candidates();
}

// src/core/peak-detection.ts
function findPeaksAtThreshold({
  audioSampleRate,
  data,
  threshold,
  offset = 0
}) {
  if (threshold < 0 || threshold > 1) {
    throw new Error(
      "Invalid threshold: " + threshold + ". Threshold must be between 0 and 1."
    );
  }
  if (audioSampleRate <= 0) {
    throw new Error(
      "Invalid sample rate: " + audioSampleRate + ". Sample rate must be positive."
    );
  }
  const peaks = [];
  const skipForwardIndexes = computeIndexesToSkip(
    peakSkipDuration,
    audioSampleRate
  );
  if (!(skipForwardIndexes >= 1)) {
    throw new RangeError(
      `Invalid sample rate: ${audioSampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz, where the skip after a peak is a whole sample.`
    );
  }
  const { length } = data;
  for (let i = offset; i < length; i += 1) {
    if (data[i] > threshold) {
      peaks.push(i);
      i += skipForwardIndexes - 1;
    }
  }
  return {
    peaks,
    threshold
  };
}
async function findPeaks({
  audioSampleRate,
  channelData
}) {
  if (audioSampleRate <= 0) {
    throw new Error(
      `Invalid sample rate: ${audioSampleRate}. Sample rate must be positive.`
    );
  }
  if (!channelData || channelData.length === 0) {
    throw new Error("Invalid channel data: buffer is empty or undefined.");
  }
  let validPeaks = [];
  let validThreshold = 0;
  await descendingOverThresholds(async (threshold) => {
    const { peaks } = findPeaksAtThreshold({
      audioSampleRate,
      data: channelData,
      threshold
    });
    if (peaks.length < minPeaks) {
      return false;
    }
    validPeaks = peaks;
    validThreshold = threshold;
    return true;
  });
  return {
    peaks: validPeaks,
    threshold: validThreshold
  };
}
function levelReference(data, audioSampleRate) {
  const window = computeIndexesToSkip(peakSkipDuration, audioSampleRate);
  if (!(window >= 1)) {
    throw new RangeError(`Invalid sample rate: ${audioSampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz.`);
  }
  const count = Math.ceil(data.length / window);
  const maxima = new Float32Array(count);
  for (let w = 0; w < count; w += 1) {
    const end = Math.min(data.length, (w + 1) * window);
    let maximum = 0;
    for (let i = w * window; i < end; i += 1) {
      if (data[i] > maximum) {
        maximum = data[i];
      }
    }
    maxima[w] = maximum;
  }
  if (count === 0) {
    return 0;
  }
  maxima.sort();
  return maxima[Math.floor((count - 1) * levelPercentile / 100)];
}
async function findPeaksRelativeToLevel({
  audioSampleRate,
  channelData
}) {
  const level = levelReference(channelData, audioSampleRate);
  if (!(level >= silenceFloor && level < 1)) {
    return { peaks: [], threshold: 0 };
  }
  let validPeaks = [];
  let validThreshold = 0;
  await descendingOverThresholds(async (rung) => {
    const { peaks, threshold } = findPeaksAtThreshold({
      audioSampleRate,
      data: channelData,
      threshold: rung * level
    });
    if (peaks.length < minPeaks) {
      return false;
    }
    validPeaks = peaks;
    validThreshold = threshold;
    return true;
  });
  return {
    peaks: validPeaks,
    threshold: validThreshold
  };
}

// src/core/engine.ts
var defaultEngine = "tempogram";
var isRecord = (value) => typeof value === "object" && value !== null;
var refusedRealtimeLowpass = "the realtime analyzer takes none. Realtime peaks has a fixed lowpass inside analyzer.input; for another, connect getBiquadFilter(audioContext, {frequency, q}) to analyzer.node. Only analyzeFullBuffer and analyzeChannelData take engine.lowpass";
var removedOptions = /* @__PURE__ */ new Map([
  ["detector", "use engine: 'peaks' or 'tempogram'"],
  ["continuousAnalysis", "use engine: {name: 'peaks', restartAfterSeconds}"],
  ["stabilizationTime", "use engine: {name: 'peaks', restartAfterSeconds}"],
  ["muteTimeInIndexes", "it has no replacement: remove it"],
  ["tempogramMode", "use engine: {name: 'tempogram', mode: 'measured'}"],
  ["frequencyValue", "with analyzeFullBuffer or analyzeChannelData, use engine: {name: 'peaks', lowpass: {frequency}}. Only they take one: realtime peaks has a fixed lowpass inside analyzer.input"],
  ["qualityValue", "with analyzeFullBuffer or analyzeChannelData, use engine: {name: 'peaks', lowpass: {q}}. Only they take one: realtime peaks has a fixed lowpass inside analyzer.input"]
]);
var optionKeys = Object.freeze({
  realtime: Object.freeze(["engine", "tempoRange", "processorUrl", "liveInput", "debug"]),
  offline: Object.freeze(["engine", "tempoRange"])
});
var misplacedOptions = Object.freeze({
  realtime: /* @__PURE__ */ new Map([
    ["lowpass", refusedRealtimeLowpass],
    ["restartAfterSeconds", "it is a setting of peaks, given as engine: {name: 'peaks', restartAfterSeconds}"],
    ["mode", "it is a setting of the tempogram, given as engine: {name: 'tempogram', mode: 'measured'}"]
  ]),
  offline: /* @__PURE__ */ new Map([
    ["lowpass", "it is a setting of peaks, given as engine: {name: 'peaks', lowpass}"],
    ["processorUrl", "only createRealtimeBpmAnalyzer takes it"],
    ["liveInput", "only createRealtimeBpmAnalyzer takes it"],
    ["debug", "only createRealtimeBpmAnalyzer takes it, since whole-buffer analysis emits no events"]
  ])
});
var engineKeys = Object.freeze({
  realtime: Object.freeze({
    peaks: Object.freeze(["name", "restartAfterSeconds"]),
    tempogram: Object.freeze(["name", "mode"])
  }),
  offline: Object.freeze({
    peaks: Object.freeze(["name", "lowpass"])
  })
});
var refusedEngineKeys = Object.freeze({
  realtime: /* @__PURE__ */ new Map([
    ["lowpass", refusedRealtimeLowpass],
    ["restartAfterSeconds", "only peaks takes it: the tempogram's memory of past tempos fades on its own, so it follows a tempo change"],
    ["mode", "only the tempogram takes it"]
  ]),
  offline: /* @__PURE__ */ new Map([
    ["restartAfterSeconds", "whole-buffer analysis has no stream to follow: it analyses the buffer in one call, so nothing restarts"],
    ["mode", "only the realtime tempogram takes it"]
  ])
});
function assertEngineKeys(value, path, allowed) {
  const refused = Object.keys(value).find((key) => !allowed.includes(key));
  if (refused === void 0) {
    return;
  }
  const settings = allowed.filter((key) => key !== "name");
  const where = path === "realtime" ? "Realtime" : "Whole-buffer";
  const advice = refusedEngineKeys[path].get(refused) ?? `it takes only ${settings.join(" and ")}`;
  throw new TypeError(`${where} engine ${String(value.name)} takes no setting ${refused}: ${advice}.`);
}
function assertNoRemovedOptions(options) {
  if (!isRecord(options)) {
    return;
  }
  const name = Object.keys(options).find((key) => removedOptions.has(key));
  if (name !== void 0) {
    throw new TypeError(`The option ${name} was removed in v6: ${removedOptions.get(name)}.`);
  }
}
function assertOptions(options, path) {
  if (options === void 0 || options === null) {
    return;
  }
  if (!isRecord(options) || Array.isArray(options)) {
    throw new TypeError(`The options are an object, not ${kindOf(options)}.`);
  }
  assertNoRemovedOptions(options);
  const allowed = optionKeys[path];
  const refused = Object.keys(options).find((key) => !allowed.includes(key));
  if (refused === void 0) {
    return;
  }
  const where = path === "realtime" ? "createRealtimeBpmAnalyzer takes" : "analyzeFullBuffer and analyzeChannelData take";
  const listed = `${allowed.slice(0, -1).join(", ")} and ${allowed[allowed.length - 1]}`;
  const advice = misplacedOptions[path].get(refused) ?? `${path === "realtime" ? "its" : "their"} options are ${listed}`;
  throw new TypeError(`${where} no option ${refused}: ${advice}.`);
}
function resolveOfflineEngine(engine, sampleRate) {
  const value = engine ?? defaultEngine;
  if (value === "tempogram") {
    return { name: value, lowpass: {} };
  }
  if (value === "peaks") {
    assertPeaksSampleRate(sampleRate);
    return { name: value, lowpass: {} };
  }
  if (!isRecord(value) || value.name !== "peaks") {
    throw new RangeError(`Invalid engine: ${JSON.stringify(value)}. Use 'peaks', 'tempogram' or {name: 'peaks', lowpass}.`);
  }
  assertEngineKeys(value, "offline", engineKeys.offline.peaks);
  const { lowpass } = value;
  resolveLowpass(lowpass, sampleRate);
  assertPeaksSampleRate(sampleRate);
  const settings = lowpass ?? {};
  return { name: "peaks", lowpass: { frequency: settings.frequency, q: settings.q } };
}
function assertPeaksSampleRate(sampleRate) {
  if (!(sampleRate >= peaksMinSampleRate)) {
    throw new RangeError(
      `Invalid sample rate: ${sampleRate}. The peaks engine needs at least ${peaksMinSampleRate} Hz, where the skip after a peak is a whole sample.`
    );
  }
}
function toReading(tempos, audio, engine, tempoRange, calibrated = true) {
  const top = tempos[0];
  if (top === void 0) {
    return null;
  }
  const candidates = tempos.slice(0, 5).map((tempo, index) => Object.freeze({
    bpm: tempo.tempo,
    relation: index === 0 ? "top" : relationTo(top.tempo, tempo.tempo)
  }));
  return Object.freeze({
    bpm: top.tempo,
    bpmExact: top.exact,
    // The engine's raw score, mapped to the chance this reading is right, or null when the reading's tempo or the
    // analysis's range is outside the measured tempo range, or the calibration never saw such a reading
    confidence: calibrated ? calibrate(engine, top.confidence, top.tempo, tempoRange) : null,
    candidates: Object.freeze(candidates),
    audio: Object.freeze({ from: audio.from, to: audio.to, contextTime: audio.contextTime }),
    engine
  });
}

// src/core/detect-tempo.ts
async function detectTempo(channelData, sampleRate, tempoRange) {
  const fixed = await findPeaks({
    audioSampleRate: sampleRate,
    channelData
  });
  if (fixed.peaks.length > 0) {
    return { tempos: temposOf(fixed.peaks, sampleRate, tempoRange), calibrated: true };
  }
  const relative = await findPeaksRelativeToLevel({
    audioSampleRate: sampleRate,
    channelData
  });
  return { tempos: temposOf(relative.peaks, sampleRate, tempoRange), calibrated: false };
}
function temposOf(peaks, sampleRate, tempoRange) {
  const intervals = identifyIntervals(peaks);
  const tempos = groupByTempo({
    audioSampleRate: sampleRate,
    intervalCounts: intervals,
    tempoRange
  });
  return getTopCandidates(tempos);
}

// src/core/offline.ts
async function analyzeSamples(channelData, sampleRate, options, lowpass) {
  assertFiniteSamples(channelData);
  assertOptions(options, "offline");
  const engine = resolveOfflineEngine(options?.engine, sampleRate);
  const tempoRange = resolveTempoRange(options?.tempoRange);
  const audio = { from: 0, to: channelData.length / sampleRate, contextTime: null };
  if (engine.name === "tempogram") {
    return toReading(detectTempogram(channelData, sampleRate, tempoRange), audio, "tempogram", tempoRange);
  }
  const filtered = await lowpass(engine.lowpass);
  const { tempos, calibrated } = await detectTempo(filtered, sampleRate, tempoRange);
  return toReading(tempos, audio, "peaks", tempoRange, calibrated);
}
function assertFiniteSamples(channelData) {
  for (let i = 0; i < channelData.length; i += 1) {
    if (!Number.isFinite(channelData[i])) {
      throw new Error(`Invalid channel data: sample ${i} is ${channelData[i]}, and every sample must be a finite number.`);
    }
  }
}

// src/node.ts
async function analyzeChannelData(channelData, sampleRate, options) {
  if (!(channelData instanceof Float32Array) || channelData.length === 0) {
    throw new Error("Invalid channel data: expected a non-empty Float32Array.");
  }
  return analyzeSamples(channelData, sampleRate, options, async (lowpass) => applyLowpass(channelData, sampleRate, lowpass));
}
export {
  RELATION_TOLERANCE,
  analyzeChannelData,
  applyLowpass
};
//# sourceMappingURL=node.mjs.map
