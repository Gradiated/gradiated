import { historicalPoints, type MeasurementPoint, type MeasurementSeries } from "./MeasurementChart";
import type { FabricUsage } from "./measurementData";

export const latestMeasuredFabric = {
  experiment: "146",
  usage: { clbs: 12756, luts: 67301, registers: 49985, dsps: 161, bram: 20.5, uram: 0 },
  ddr4KiB: (53_440 + 32_768) / 1024,
} satisfies { experiment: string; usage: FabricUsage; ddr4KiB: number };

type CalibrationRun = {
  id: string;
  name: string;
  runId: string;
  tps: readonly [number, number, number];
  ttft?: readonly [number, number, number];
  energyMj?: number;
};

const onChipRuns: readonly CalibrationRun[] = [
  {id: "25", name: "Pair feed-forward down-projection rows", runId: "ff-down-row-pair-v1-board-20261125T193021Z", tps: [1460.2515, 1333.5167, 981.7688], ttft: [5.34336, 6.34535, 61.10293], energyMj: 3.300835},
  {id: "26", name: "Process SiLU activations in blocks", runId: "ff-silu-block16-board-20261125T201024Z", tps: [1763.818, 1582.1899, 1110.2347], ttft: [4.04658, 4.80109, 49.67776], energyMj: 2.786078},
  {id: "28", name: "Combine blocked SiLU with paired rows", runId: "ff-silu-down-combination-board-20261125T205346Z", tps: [1902.3357, 1692.7485, 1163.5657], ttft: [3.59086, 4.26674, 45.67407], energyMj: 2.601804},
  {id: "29", name: "Widen attention query–key scoring", runId: "silu-down-qk-board-20261125T213000Z", tps: [2032.2236, 1830.3149, 1298.6542], ttft: [3.54853, 4.20361, 42.81354], energyMj: 2.393452},
  {id: "30", name: "Project four QKV rows in parallel", runId: "qkv-four-row-board-20261125T221511Z", tps: [2249.4637, 2004.6754, 1384.0715], ttft: [3.01769, 3.5975, 38.21392], energyMj: 2.195507},
  {id: "33", name: "Buffer four feed-forward gate and up lanes", runId: "ff-gate-up-four-lane-board-20261125T2256Z", tps: [2507.7151, 2207.2501, 1477.7001], ttft: [2.51298, 2.9884, 33.7585], energyMj: 1.991077},
  {id: "35", name: "Run two attention heads in parallel", runId: "attention-parallel-heads-board-20261126T122638Z", tps: [3189.3527, 2934.781, 2207.1003], ttft: [2.43555, 2.84407, 26.48301], energyMj: 1.518142},
  {id: "36", name: "Stream feed-forward down-projection", runId: "ff-down-stream-board-20261126T135645Z", tps: [3668.0728, 3335.3412, 2426.2277], ttft: [1.95864, 2.3063, 22.50811], energyMj: 1.309803},
  {id: "37", name: "Stream RMS normalization scaling", runId: "rms-scale-stream-board-20261126T145831Z", tps: [4196.3541, 3766.4717, 2646.6114], ttft: [1.571, 1.85521, 19.18137], energyMj: 1.161057},
  {id: "39", name: "Process four coordinates per attention head", runId: "attention-four-coordinate-lanes-board-20261126T154744Z", tps: [4686.8944, 4298.473, 3205.3221], ttft: [1.53727, 1.8172, 17.06279], energyMj: 1.006497},
  {id: "45", name: "Faster exact attention exponentials", runId: "attention-quad-exact-exponential-board-20261126T164506Z", tps: [5225.9716, 4911.7427, 3930.8856], ttft: [1.51245, 1.7691, 15.19086], energyMj: 0.871674},
  {id: "46", name: "Wider attention-output projection and RMS squares on load", runId: "output-projection-rms-square-board-20261126T175355Z", tps: [6284.8727, 5835.8864, 4501.3245], ttft: [1.15304, 1.35287, 12.05983], energyMj: 0.733207},
  {id: "47", name: "Widen the feed-forward pipeline", runId: "ff-wider-streamed-board-20261126T185359Z", tps: [7289.0942, 6691.9466, 4994.0612], ttft: [0.91588, 1.06807, 9.93246], energyMj: 0.632565},
  {id: "49", name: "Stream attention exponentials and probabilities", runId: "attention-exp-probability-stream-board-20261126T200945Z", tps: [8506.3154, 8108.9364, 6787.8455], ttft: [0.88947, 1.037, 8.26907], energyMj: 0.511183},
  {id: "50", name: "Buffer sixteen final-score lanes", runId: "buffered-final-score-board-20261126T211723Z", tps: [10216.5073, 9648.68, 7834.4324], ttft: [0.86985, 1.01991, 8.24998], energyMj: 0.450206},
  {id: "51", name: "Buffer eight parallel QKV rows", runId: "qkv-eight-buffered-board-20261126T221745Z", tps: [11557.8382, 10836.4319, 8599.896], ttft: [0.74454, 0.87303, 7.15137], energyMj: 0.398924},
  {id: "53", name: "Balance gate and up projection with eight down rows", runId: "ff-balanced-coordinate-pair-board-20261127T022237Z", tps: [15989.3629, 15629.7279, 14289.7039], ttft: [0.61306, 0.7076, 4.98393], energyMj: 0.27167},
  {id: "54", name: "Overlap rotation with QKV projection", runId: "qk-rotation-overlap-board-20261127T061141Z", tps: [19856.8965, 19304.4865, 17300.9523], ttft: [0.54231, 0.63017, 4.41282], energyMj: 0.227395},
  {id: "55", name: "Issue sixteen attention coordinates at once", runId: "attention-vector-issue-board-20261126T235224Z", tps: [13679.9305, 13415.7199, 12416.0291], ttft: [0.7344, 0.84478, 6.01541], energyMj: 0.317268},
  {id: "56", name: "Use exact guarded RMS seed selection", runId: "ddr4-resident-board-20261127T134024Z", tps: [20669.5398, 20072.1935, 17914.6729], ttft: [0.5164, 0.59531, 4.21776], energyMj: 0.23107},
  {id: "57", name: "Score two coordinates per lane", runId: "logits-coordinate-pair-board-20261127T041637Z", tps: [17812.4509, 17366.9307, 15727.7241], ttft: [0.61145, 0.7069, 4.97604], energyMj: 0.2515},
];

const ddr4Runs: readonly CalibrationRun[] = [
  { id: "58", name: "Keep weights and K/V in DDR4", runId: "ddr4-resident-board-20261127T134024Z", tps: [1801.19779, 1712.79351, 1421.52228], ttft: [3.660177, 4.302563, 37.175372], energyMj: 2.44944 },
  { id: "59", name: "Overlap weight requests", runId: "ddr4-learned-overlap-board-20261127T150943Z", tps: [2395.98327, 2241.86645, 1767.71312], ttft: [2.813434, 3.317933, 30.254853], energyMj: 1.92986861 },
  { id: "60", name: "Overlap KV cache requests", runId: "ddr4-cache-overlap-board-20261127T162808Z", tps: [2669.7357, 2568.4344, 2217.8495], ttft: [2.76897, 3.25259, 26.63169], energyMj: 1.6581 },
  { id: "61", name: "Fetch two down-projection rows together", runId: "ddr4-down-pair-board-20261127T174840Z", tps: [2912.7, 2792.9, 2383.1], ttft: [2.426, 2.851, 23.606], energyMj: 1.5199 },
  { id: "62", name: "Share a gate and up weight buffer", runId: "ddr4-gate-up-shared-tile-board-20261127T192222Z", tps: [2950.7, 2827.5, 2408.2], ttft: [2.376, 2.789, 23.175], energyMj: 1.4949 },
  { id: "66", name: "Read scoring weights ahead", runId: "ddr4-score-read-ahead-board-20261127T205937Z", tps: [3014.1, 2885.8, 2450.4], ttft: [2.368, 2.784, 23.169], energyMj: 1.4658 },
  { id: "67", name: "Stream rows of scoring weights", runId: "ddr4-score-row-stream-board-20261127T215232Z", tps: [3134.4, 2995.9, 2529.2], ttft: [2.356, 2.770, 23.151], energyMj: 1.4253 },
  { id: "68", name: "Stream gate and up weight rows", runId: "ddr4-gate-up-row-stream-board-20261127T224700Z", tps: [3225.8, 3079.3, 2588.5], ttft: [2.254, 2.650, 22.254], energyMj: 1.3851 },
  { id: "69", name: "Start multiplying with the first down row", runId: "ddr4-down-row-stream-board-20261127T234335Z", tps: [3277.1, 3125.7, 2620.9], ttft: [2.201, 2.589, 21.794], energyMj: 1.3616 },
  { id: "70", name: "Stream the attention projection weight rows", runId: "ddr4-front-projection-row-stream-board-20261128T004346Z", tps: [3329.9, 3174.1, 2655.4], ttft: [2.149, 2.527, 21.335], energyMj: 1.3399 },
  { id: "71", name: "Read attention projection weights ahead", runId: "ddr4-front-projection-read-ahead-board-20261128T123603Z", tps: [3474.9, 3305.6, 2746.8], ttft: [2.012, 2.365, 20.118], energyMj: 1.2824 },
  { id: "72", name: "Request the first gate row early", runId: "ddr4-first-gate-row-lookahead-board-20261128T135412Z", tps: [3540.03, 3364.17, 2787.30], ttft: [1.953, 2.294, 19.610], energyMj: 1.2592 },
  { id: "73", name: "Also request the first down row early", runId: "ddr4-first-down-row-lookahead-board-20261128T152427Z", tps: [3602.08, 3420.53, 2825.68], ttft: [1.899909, 2.232973, 19.136966], energyMj: 1.237800818 },
  { id: "74", name: "Run inference over the 128-bit DDR4 link", runId: "ddr4-inference-hp0-128-board-20261128T155618Z", tps: [4210.96, 3985.97, 3260.49], ttft: [1.649877, 1.937785, 16.733297], energyMj: 1.071542365 },
  { id: "75", name: "Combine the wider DDR4 link with two-way read-ahead", runId: "ddr4-two-way-lookahead-hp0-128-board-20261128T173620Z", tps: [4314.742217, 4078.812571, 3322.917226], ttft: [1.586616, 1.865004, 16.164282], energyMj: 1.046210984 },
  { id: "77", name: "Fetch the first scoring weights ahead of time", runId: "ddr4-first-score-lookahead-board-20261128T202423Z", tps: [4361.17, 4120.75, 3350.07], ttft: [1.587036, 1.861674, 16.162342], energyMj: 1.042279 },
  { id: "80", name: "Pack the shared embedding and scoring weights", runId: "exp80-physical-acer-compare-01", tps: [4147.366663, 3929.279723, 3222.379205], ttft: [1.600836, 1.879374, 16.215602], energyMj: 1.089081507 },
  { id: "112", name: "Keep four weight reads in flight", runId: "ddr4-four-learned-credits-board-20261129T113520Z", tps: [5567.374933, 5181.512893, 4018.744282], ttft: [1.285838, 1.51086, 13.7244675], energyMj: 0.86353882 },
  { id: "114", name: "Request the first attention weights earlier", runId: "ddr4-first-qkv-repeat-20261129T132437Z", tps: [5591.319937, 5202.139002, 4030.938748], ttft: [1.276597, 1.50298, 13.654696], energyMj: 0.856951567 },
  { id: "115", name: "Keep four value-cache reads in flight", runId: "exp115-value-cache-physical-repeat-01", tps: [5886.935841, 5552.323583, 4489.831165], ttft: [1.2753525, 1.49742, 12.892804], energyMj: 0.800376565 },
  { id: "117", name: "Keep eight weight reads in flight during inference", runId: "exp117-eight-learned-physical-01", tps: [5743.882846, 5333.348145, 4109.677969], ttft: [1.257213, 1.4791795, 13.49745], energyMj: 0.839936223 },
  { id: "118", name: "Combine earlier attention reads with four value-cache reads", runId: "ddr4-qkv-and-value-board-20261129T153845Z", tps: [5913.106374, 5575.953998, 4504.871143], ttft: [1.267378, 1.488275, 12.8305285], energyMj: 0.796141061 },
  { id: "120", name: "Overlap eight weight reads and four value-cache reads", runId: "ddr4-eight-learned-four-value-repeat-20261129T170243Z", tps: [6061.986055, 5707.490095, 4590.622441], ttft: [1.2536225, 1.4720345, 12.7284125], energyMj: 0.783174 },
  { id: "121", name: "Keep four key-cache reads in flight", runId: "ddr4-wider-key-repeat-20261129T182022Z", tps: [6273.759220, 6008.060285, 5104.224802], ttft: [1.256803, 1.474705, 12.00522], energyMj: 0.740450797 },
  { id: "123", name: "Skip value reads that would contribute zero", runId: "ddr4-eight-learned-zero-value-repeat-20261129T192417Z", tps: [6081.309430, 5728.593949, 4710.591653], ttft: [1.2530575, 1.4722295, 12.704637], energyMj: 0.775686440 },
  { id: "124", name: "Combine eight weight reads with the wider cache", runId: "ddr4-eight-learned-on-four-key-value-repeat-20261129T201827Z", tps: [6465.52, 6184, 5231.91], ttft: [1.236573, 1.449524, 11.846008], energyMj: 0.718650 },
  { id: "125", name: "Skip unused value reads on the wider cache", runId: "ddr4-four-key-zero-value-board-20261129T212501Z", tps: [6489, 6209, 5389], ttft: [1.235, 1.450, 11.812], energyMj: 0.7119 },
  { id: "126", name: "Keep six cache reads in flight", runId: "ddr4-six-cache-reads-repeat-20261129T221614Z", tps: [6743.11, 6522.81, 5744.43], ttft: [1.230, 1.442, 11.308], energyMj: 0.6834 },
  { id: "129", name: "Prefetch two down-projection rows", runId: "ddr4-down-pair-shadow-board-20261129T231135Z", tps: [6858.18, 6541.54, 5485.15], ttft: [1.137376, 1.333269, 10.977269], energyMj: 0.685045 },
  { id: "132", name: "Prefetch two down rows with six cache reads", runId: "ddr4-down-pair-on-six-cache-repeat-20261130T010426Z", tps: [7169.81, 6922.38, 6051.73], ttft: [1.135132, 1.328213, 10.448929], energyMj: 0.644231 },
  { id: "133", name: "Skip zero-weight value reads and retire results in order", runId: "ddr4-ordered-zero-value-board-20261130T013305Z", tps: [6771.77, 6560.67, 5909.93], ttft: [1.2293475, 1.43967, 11.2463575], energyMj: 0.671662 },
  { id: "134", name: "Prefetch a second feed-forward gate row", runId: "ddr4-two-gate-rows-repeat-20261130T014912Z", tps: [7283.38, 7028.41, 6133.89], ttft: [1.113246, 1.300743, 10.242228], energyMj: 0.626444 },
  { id: "135", name: "Keep eight same-plane cache reads in flight", runId: "ddr4-eight-cache-reads-board-20261130T024650Z", tps: [6886, 6703, 6037], ttft: [1.230, 1.443, 11.053], energyMj: 0.658957 },
  { id: "139", name: "Skip zero-weight values with paired prefetch", runId: "ddr4-ordered-zero-on-paired-shadow-board-20261130T040834Z", tps: [7317.20, 7073.13, 6320.76], ttft: [1.1116415, 1.296638, 10.1790215], energyMj: 0.618341 },
  { id: "140", name: "Combine eight cache reads with paired prefetch", runId: "ddr4-eight-cache-on-paired-shadow-repeat-20261130T055842Z", tps: [7454, 7241, 6468], ttft: [1.106, 1.293, 9.979], energyMj: 0.610778 },
  { id: "141", name: "Prefetch a third feed-forward gate row", runId: "ddr4-third-gate-row-repeat-20261130T050043Z", tps: [7433.01, 7169.67, 6240.04], ttft: [1.078966, 1.2627375, 9.9727795], energyMj: 0.614118 },
  { id: "142", name: "Skip zero-weight values with eight cache reads", runId: "ddr4-ordered-zero-on-eight-cache-board-20261130T073855Z", tps: [7479.44, 7274.44, 6613.72], ttft: [1.105941, 1.293493, 9.9289795], energyMj: 0.605732 },
  { id: "143", name: "Prefetch a third gate row with zero-weight value skipping", runId: "ddr4-third-gate-on-ordered-zero-repeat-20261130T071229Z", tps: [7470.28, 7214.36, 6436.42], ttft: [1.078051, 1.2621125, 9.9137545], energyMj: 0.610958 },
  { id: "145", name: "Prefetch a third gate row with eight cache reads", runId: "ddr4-third-gate-on-eight-cache-board-20261130T082935Z", tps: [7608.75, 7387.97, 6587.16], ttft: [1.075311, 1.257227, 9.705627], energyMj: 0.600278 },
];

const mean = (values: CalibrationRun["tps"]) => (values[0] + values[1] + values[2]) / 3;

export const finalTinyTransformerMeasurement = {
  experiment: "146",
  label: "Prefetch a third gate row while skipping zero-weight values",
  runId: "ddr4-third-gate-on-eight-cache-sparse-repeat-20261130T101912Z",
  value: {
    decodeTps: mean([7640.28, 7423.04, 6736.72]),
    ttftMs: mean([1.074260, 1.256382, 9.669172]),
    joulesPerToken: 0.595406 / 1000,
  },
} satisfies MeasurementPoint;

const points = (runs: readonly CalibrationRun[]): MeasurementPoint[] =>
  runs.map(({ id, name, runId, tps, ttft, energyMj }) => ({
    experiment: id,
    label: name,
    runId,
    value: {
      decodeTps: mean(tps),
      ttftMs: ttft ? mean(ttft) : null,
      joulesPerToken: energyMj === undefined ? null : energyMj / 1000,
    },
  }));

const earlyDdrTrials = new Set(["14", "15", "16", "17"]);

export const localCalculationExperiments = new Set([
  "3", "4", "5", "8", "9", "10", "11", "12", "18", "19", "20", "21", "22", "24",
  "26", "45", "56",
]);

export const campaignMeasurements: MeasurementSeries = {
  title: "Board measurements · logarithmic axes",
  caption: "KV260 inference measurements in experiment-number order. The vertical axes are logarithmic. Through experiment 24, the timings are pooled across replies. Later timings use the mean of the three per-prompt medians. Energy per useful output token comes from mixed-prompt power windows. A dash marks an unavailable reading. All weights and the persistent KV cache reside in DDR4 from experiment 58 onward.",
  ddr4From: "58",
  logTicks: {
    ttftMs: [1, 10, 100, 1000],
    decodeTps: [100, 1000, 10000, 100000],
    joulesPerToken: [0.0001, 0.001, 0.01, 0.1],
  },
  points: [
    ...historicalPoints.filter(({ experiment }) => !earlyDdrTrials.has(experiment)),
    ...points(onChipRuns),
    ...points(ddr4Runs),
    finalTinyTransformerMeasurement,
  ],
};

const tokenLoopExperiments = new Set(["Baseline", "1", "2"]);
const ddr4Start = campaignMeasurements.points.findIndex(
  ({ experiment }) => experiment === campaignMeasurements.ddr4From,
);

export const revealCampaignMeasurements = (scene: string) =>
  ({ experiment }: MeasurementPoint, index: number) => {
    switch (scene) {
      case "measure-token-loop":
        return tokenLoopExperiments.has(experiment);
      case "measure-finish-sooner":
        return tokenLoopExperiments.has(experiment) || localCalculationExperiments.has(experiment);
      case "measure-feed-the-lanes":
        return index < ddr4Start;
      case "measure-move-to-ddr":
      case "measure-ddr-recovery":
      case "measure-ddr-final":
      case "outlook-trends":
        return true;
      default:
        return experiment === "Baseline";
    }
  };

const earlierMeasurementScenes = [
  "measuring-inference", "measure-token-loop", "measure-finish-sooner", "measure-feed-the-lanes",
];

const measurementStrips = earlierMeasurementScenes.slice(1).flatMap((scene, index) => {
  const reveal = revealCampaignMeasurements(scene);
  const previous = revealCampaignMeasurements(earlierMeasurementScenes[index]);
  const strips: { scene: string; firstIndex: number; lastIndex: number }[] = [];

  campaignMeasurements.points.forEach((point, pointIndex) => {
    if (!reveal(point, pointIndex) || previous(point, pointIndex)) return;

    const strip = strips.at(-1);
    if (strip && strip.lastIndex + 1 === pointIndex) {
      strip.lastIndex = pointIndex;
    } else {
      strips.push({ scene, firstIndex: pointIndex, lastIndex: pointIndex });
    }
  });

  return strips;
});

export const highlightCampaignMeasurements = (scene: string) =>
  measurementStrips.map(({ scene: stripScene, firstIndex, lastIndex }) => ({
    firstIndex,
    lastIndex,
    active: scene === stripScene,
  }));
