import { ArticleOpening } from "../../../shared/ArticleOpening";
import { memo, useRef } from "react";
import { SectionFab } from "../../../../../../product/website/src/components/design";
import { InferenceProfile } from "../../../shared/figures/InferenceProfile";
import { useRailDocNav } from "../../../../../../product/website/src/components/design/RailShell";
import { ChipLayersArtwork } from "../../../../../../product/website/src/components/sand-library/ChipLayersArtwork";
import testSetupPhoto from "../assets/kv260-test-setup.jpg";
import {
  bibliography,
  chapters,
  closingSceneKeys,
  featuredExperiments,
  figureTitles,
  introduction,
  lectureScenes,
  measurementStepFor,
  scenes,
  type FeaturedExperiment,
} from "./scenes";
import { useActiveScene } from "./useFpgaJourney";
import { ReconfigureFigure } from "./LogicFigures";
import { ClockTimingFigure } from "./ClockFigures";
import { BoundaryFigure, ResourcesFigure } from "./DeviceFigures";
import { BoardMeasurementTransition } from "./BoardMeasurementTransition";
import { MeasuredProfile } from "./MeasuredProfile";
import { MeasurementChart, experimentNumbers } from "./MeasurementChart";
import { campaignMeasurements, highlightCampaignMeasurements, latestMeasuredFabric, localCalculationExperiments, revealCampaignMeasurements } from "./campaignMeasurements";
import { campaignComparisons, finalDdrComparison, type CampaignScene } from "./campaignComparisons";
import { LaterComparison } from "./LaterComparison";
import { laterComparisons, type ComparisonScene } from "./laterComparisons";
import { FabricUsageChart, MeasurementMechanism } from "./MeasurementMechanism";
import { measurements } from "./measurementData";
import { ChipComparisonProfiles } from "./ChipComparisonProfiles";
import "../../../../../../product/website/src/components/sand-library/sand-library.css";
import "./fpga.css";
import { continuationFor } from "./ChipContinuation";
import { applicationFor } from "./ApplicationEnvironments";
import { ContinuationWorld, worldSceneKeys } from "./ContinuationWorld";
import { TransformerFigure } from "./TransformerFigures";
import { OurBoardFigure } from "./LearningFigures";
import { NeuronFigure } from "./NeuronFigure";

const Markup = memo(
  ({ html, className }: { html: string; className?: string }) => (
    <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
  ),
);

const railGroups = [
  {
    items: chapters.map(({ id, label }) => ({ href: `#${id}`, label })),
  },
];

const featuredSceneFor = (experiment: string) => {
  if (experiment === "1" || experiment === "2") return "measure-token-loop";
  if (localCalculationExperiments.has(experiment)) return "measure-finish-sooner";
  if (Number(experiment) >= 112) return "measure-ddr-recovery";
  if (Number(experiment) >= 58 || ["14", "15", "16", "17"].includes(experiment)) {
    return "measure-move-to-ddr";
  }

  return "measure-feed-the-lanes";
};

const experimentAnchors = new Map(
  lectureScenes.filter(({ key }) => key.startsWith("measure-")).map(({ key }) => {
    const experiment = campaignComparisons[key as CampaignScene]?.number
      ?? experimentNumbers[measurementStepFor(key)];

    return [`fpga-${key}`, `fpga-${featuredSceneFor(experiment)}`];
  }),
);

const ActiveFigure = ({
  group,
  scene,
  lecture,
}: {
  group: number;
  scene: string;
  lecture?: boolean;
}) => {
  if ((worldSceneKeys as readonly string[]).includes(scene))
    return (
      <ContinuationWorld
        key={scene === "board-request" ? "our-board" : scene}
        scene={scene}
        lecture={lecture}
      />
    );
  switch (group) {
    case 0:
      return <ReconfigureFigure scene={scene} />;
    case 1:
      return <ClockTimingFigure />;
    case 2:
      return scene === "neuron" || scene === "neuron-next" ? (
        <NeuronFigure key={scene} scene={scene} />
      ) : (
        <ResourcesFigure scene={scene} />
      );
    case 3:
      return scene === "our-board" ? (
        <OurBoardFigure />
      ) : (
        <BoundaryFigure scene={scene} />
      );
    case 4:
      return <TransformerFigure scene={scene} />;
    case 5:
      return <ChipComparisonProfiles />;
    case 6: {
      const overview = scene === "outlook-trends";
      const figureScene = overview ? (lecture ? "measure-ddr-recovery" : "measure-ddr-final") : scene;
      const example = featuredExperiments[figureScene as FeaturedExperiment];
      const diagram = example?.figure ?? scene;
      const comparison = diagram === "measure-ddr-final"
        ? finalDdrComparison
        : laterComparisons[diagram as ComparisonScene] ?? campaignComparisons[diagram as CampaignScene];
      const diagramStep = measurementStepFor(diagram);
      const chartStep = lecture ? diagramStep : overview ? undefined : campaignMeasurements.points.findIndex(
        ({ experiment }) => experiment === (example?.point ?? "Baseline"),
      );

      return (
        <div className="fpga-measurement-stage" data-overview={overview}>
          <div className="fpga-mechanism-reveal" aria-hidden={overview}>
            {comparison
              ? <LaterComparison
                  comparison={comparison}
                  showResources={lecture}
                  showArticleDetail={!lecture}
                />
              : <MeasurementMechanism step={diagramStep} showResources={lecture} />}
          </div>
          <MeasurementChart
            step={chartStep}
            overview={overview}
            series={lecture ? undefined : campaignMeasurements}
            reveal={lecture ? undefined : revealCampaignMeasurements(scene)}
            strips={lecture ? undefined : highlightCampaignMeasurements(scene)}
          />
        </div>
      );
    }
    default:
      throw new Error(`Unknown FPGA figure ${group}`);
  }
};

const kv260LectureSpecifications = [
  {
    label: "Main memory",
    value: (
      <a
        href="https://docs.amd.com/r/en-US/ds987-k26-som/Functional-Overview-and-Block-Diagram"
        target="_blank"
        rel="noopener noreferrer"
      >
        4 GB DDR4 · 19.2 GB/s peak
      </a>
    ),
  },
  {
    label: "FPGA memory",
    value: "648 KiB block RAM + 2.25 MiB UltraRAM",
  },
  {
    label: "Distributed RAM",
    value: "Up to about 450 KiB in writable LUTs",
  },
  {
    label: "Parallel arithmetic",
    value: "1,248 DSP multiply-add units",
  },
  {
    label: "Our model",
    value: "26,720 parameters · about 52 KiB at 16 bits, held in block RAM",
  },
  {
    label: "Fixed weights",
    value: "Can be built into LUTs and wiring",
  },
];

export const FpgaInferenceProfile = ({
  lecture = false,
}: { lecture?: boolean }) => lecture ? (
  <InferenceProfile
    anchor="fpga-inference-profile"
    device="FPGA - AMD Kria KV260"
    illustrativeScores={{
      cost: 0.55,
      throughput: 0.34,
      latency: 0.58,
      capacity: 0.28,
      bandwidth: 0.3,
      energy: 0.6,
    }}
    specifications={kv260LectureSpecifications}
  />
) : <MeasuredProfile />;

export const FpgaFigureStage = ({
  scene,
  zoom,
  showTitle = true,
  lecture,
}: {
  scene: (typeof scenes)[number];
  zoom: "smooth" | "instant";
  showTitle?: boolean;
  lecture?: boolean;
}) => {
  const measurementIntro = !lecture && scene.key === "measuring-inference";
  const boardRequest = !lecture && scene.key === "board-request";
  const chipScene =
    scene.key === "memory-roles" ? "resources-together" : scene.key;
  const continuation = continuationFor(scene.key);
  const chipView =
    scene.group === 0 ||
    Boolean(continuation) ||
    Boolean(applicationFor(scene.key));

  return (
    <aside
      className="fpga-stage"
      tabIndex={0}
      aria-label="FPGA figures"
      data-scene={scene.key}
      data-zoom={zoom}
      data-figure={scene.group}
    >
      {showTitle && !chipView && scene.group < 5 && (
        <h3 className="fpga-figure-title">
          {scene.key === "neuron"
            ? "One neuron, step by step"
            : scene.key === "our-board"
              ? "Where our FPGA fits"
              : scene.key === "transformer-cache"
                ? "Keep earlier keys and values"
                : figureTitles[scene.group]}
        </h3>
      )}
      <BoardMeasurementTransition scene={scene.key} smooth={!lecture && zoom === "smooth"}>
        <div data-board-layer="" hidden={!chipView} aria-hidden={!chipView}>
          <ReconfigureFigure
            scene={measurementIntro ? "board-request" : chipView ? chipScene : "inside-chip"}
            detail={
              measurementIntro || continuation?.detail || continuation?.world ? (
                <ActiveFigure
                  group={scene.group}
                  scene={measurementIntro ? "board-request" : scene.key}
                  lecture={lecture}
                />
              ) : undefined
            }
          />
        </div>
        {(boardRequest || scene.group === 6) && (
          <div data-measurement-layer="" hidden={boardRequest} aria-hidden={boardRequest}>
            <ActiveFigure group={6} scene={boardRequest ? "measuring-inference" : scene.key} lecture={lecture} />
          </div>
        )}
        {!chipView && scene.group !== 6 && <ActiveFigure group={scene.group} scene={scene.key} />}
      </BoardMeasurementTransition>
    </aside>
  );
};

const scrollScenes = scenes.filter(
  (scene) => !closingSceneKeys.some((key) => key === scene.key),
);

export const FpgaJourney = ({ author, readingMinutes }: { author: string; readingMinutes?: number }) => {
  const host = useRef<HTMLElement>(null);
  const { active, zoom } = useActiveScene(host, scrollScenes.length, experimentAnchors);
  const scene = scrollScenes[active];
  const chapter = chapters
    .filter((candidate) => candidate.index <= active)
    .at(-1);
  useRailDocNav({
    title: "Sand to Thought",
    current: chapter ? `#${chapter.id}` : "",
    groups: railGroups,
    backHref: "/library/",
  });

  return (
    <article className="fpga-article" ref={host}>
      <div className="fpga-layout">
        <SectionFab label="Article contents">
          {chapters.map(({ id, label }) => (
            <a
              key={id}
              className="gr-fab-link"
              href={`#${id}`}
              aria-current={id === chapter?.id ? "location" : undefined}
            >
              {label}
            </a>
          ))}
        </SectionFab>
        <div className="fpga-main">
          <a
            className="fpga-cover"
            href="#fpga-reconfigure"
            aria-label="Begin the FPGA guide"
          >
            <ChipLayersArtwork variant="fpga" />
          </a>
          <header className="fpga-introduction">
            <ArticleOpening html={introduction} author={author} readingMinutes={readingMinutes} />
          </header>
          <div className="fpga-opening-figures">
            <FpgaInferenceProfile />
            <figure className="fpga-test-setup">
              <img
                src={testSetupPhoto}
                alt="The test laptop beside the powered Kria KV260 board, marked with a red FPGA arrow."
                width={1192}
                height={1400}
                decoding="async"
              />
              <figcaption>Our first FPGA setup, on a vinyl player that doesn't work.</figcaption>
            </figure>
          </div>
          <div className="fpga-body fpga-columns">
            <FpgaFigureStage scene={scene} zoom={zoom} />
            <div className="fpga-prose">
              {scrollScenes.map((item, index) => (
                <section
                  key={item.key}
                  id={`fpga-${item.key}`}
                  className={`fpga-scene ${index === active ? "is-active" : ""}`}
                  data-fpga-scene={index}
                >
                  {item.key === "outlook-trends" && (
                    <div className="fpga-outlook-fabric">
                      <h4>How much of the hardware did the circuit use?</h4>
                      <FabricUsageChart
                        usage={latestMeasuredFabric.usage}
                        ddr4KiB={latestMeasuredFabric.ddr4KiB}
                        comparison={{
                          before: { label: "Experiment 1", usage: measurements[1].resources, ddr4KiB: 0 },
                          afterLabel: `Experiment ${latestMeasuredFabric.experiment}`,
                        }}
                      />
                      <p>Each bar shows the share of that resource’s capacity used. CLBs contain LUTs and flip-flops. The DDR4 labels give the size of the weights and full KV cache stored off-chip, in KiB.</p>
                    </div>
                  )}
                  <Markup html={item.html} />
                </section>
              ))}
            </div>
          </div>
          <MeasuredProfile closing />
          <Markup className="fpga-bibliography" html={bibliography} />
        </div>
      </div>
    </article>
  );
};
