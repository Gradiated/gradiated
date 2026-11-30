import { laterComparisons } from "./laterComparisons";
import { campaignComparisons } from "./campaignComparisons";
import article from "../script.md?cited-article";
import { openingSceneKeys } from "./opening";
import { applicationScenes } from "./ApplicationEnvironments";
import { architectureScenes } from "./ArchitectureTour";
import { networkIntroScenes } from "./NetworkIntro";
import { configurationScenes } from "./ChipContinuation";

export const measurementScenes = [
  "measuring-inference",
  "measure-autonomous",
  "measure-skip",
  "measure-multiply",
  "measure-divide",
  "measure-score-pipeline",
  "measure-two-lanes",
  "measure-four-lanes",
  "measure-eight-lanes",
  "measure-feedforward-divide",
  "measure-down-pipeline",
  "measure-cache-pipeline",
  "measure-attention-divide",
  "measure-lutram",
  "measure-exp-pair",
] as const;

const experimentScenes = [
  ...measurementScenes,
  ...Object.keys(laterComparisons),
  ...Object.keys(campaignComparisons),
];

export const measurementStepFor = (scene: string) => experimentScenes.indexOf(scene);

export const featuredExperiments = {
  "measure-token-loop": { figure: "measure-autonomous", point: "1" },
  "measure-finish-sooner": { figure: "measure-score-pipeline", point: "5" },
  "measure-feed-the-lanes": { figure: "measure-buffered-scoring", point: "50" },
  "measure-move-to-ddr": { figure: "measure-all-external-memory", point: "58" },
  "measure-ddr-recovery": { figure: "measure-four-weight-reads", point: "112" },
  "measure-ddr-final": { figure: "measure-ddr-final", point: "146" },
} as const;

export type FeaturedExperiment = keyof typeof featuredExperiments;

export const closingSceneKeys = [
  "chip-choices",
] as const;

export const groups = [
  [
    ...openingSceneKeys,
    ...applicationScenes,
    ...architectureScenes,
    ...configurationScenes,
  ],
  ["clock-network"],
  [
    "resources-map",
    "block-ram",
    "arithmetic-map",
    "arithmetic-blocks",
    "arithmetic-accumulate",
    "arithmetic-save",
    "arithmetic-next",
    "resource-columns",
    ...networkIntroScenes,
    "neuron-hardware",
    "neuron",
    "neuron-next",
  ],
  ["pins", "memory-roles", "our-board", "board-request"],
  ["transformer-cache-map", "transformer-cache", "token-journey"],
  closingSceneKeys,
  [...experimentScenes, ...Object.keys(featuredExperiments), "outlook-trends"],
] as const;

export const figureTitles = [
  "Inside the same FPGA",
  "Leave time for signals to settle",
  "Logic, memory and arithmetic",
  "Signals and settings have different paths",
  "From a token to the next token",
  "Different ways to organise a calculation",
  "Measuring inference on the KV260",
];

const allScenes = article.scenes.map((scene) => {
  const group = groups.findIndex((keys) =>
    (keys as readonly string[]).includes(scene.key),
  );

  if (group < 0) throw new Error(`Missing FPGA figure for ${scene.key}`);

  return { ...scene, group };
});

if (
  allScenes.length !== groups.flat().length ||
  new Set(groups.flat()).size !== groups.flat().length ||
  new Set(allScenes.map((scene) => scene.key)).size !== allScenes.length
) {
  throw new Error("FPGA prose and figure sequence do not match");
}

export const scenes = allScenes.filter(
  ({ key }) => key === "measuring-inference" || !experimentScenes.includes(key),
);

export const lectureScenes = allScenes.filter(
  ({ key }) => !Object.hasOwn(featuredExperiments, key),
);

export const chapters = scenes.flatMap((scene, index) => {
  const heading = scene.html.match(/<h2[^>]*>(.*?)<\/h2>/s);

  return heading
    ? [
        {
          id: `fpga-${scene.key}`,
          label: heading[1].replace(/<[^>]+>/g, ""),
          index,
        },
      ]
    : [];
});

export const { introduction, bibliography } = article;
