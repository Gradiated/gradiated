import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChipComparisonProfiles } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/ChipComparisonProfiles";
import {
  continuationFor,
  isLaterScene,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/ChipContinuation";
import { applicationFor } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/ApplicationEnvironments";
import { describe, expect, it } from "vitest";
import { measurements } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/measurementData";
import {
  campaignMeasurements,
  finalTinyTransformerMeasurement,
  highlightCampaignMeasurements,
  latestMeasuredFabric,
  revealCampaignMeasurements,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/campaignMeasurements";
import { campaignComparisons } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/campaignComparisons";
import {
  MeasurementChart,
  experimentPosition,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/MeasurementChart";
import { FabricDiagram } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/MeasurementMechanism";
import {
  MeasuredProfile,
  ProfilePlot,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/MeasuredProfile";
import { architectureStateFor } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/ArchitectureTour";
import {
  videoFrame,
  videoStep,
  videoTile,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/ledWallModel";
import {
  answers,
  address,
  combined,
  changedAnswers,
  writeAnswer,
  capturePair,
  initialPulse,
  lookup,
  pulseEdge,
  requestWidth,
  timingBudget,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/model";
import {
  chapters,
  closingSceneKeys,
  featuredExperiments,
  groups,
  lectureScenes,
  measurementScenes,
  measurementStepFor,
  scenes,
} from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/scenes";

describe("FPGA teaching examples", () => {
  it("keeps the measurement routing grid the same for every resource callout", () => {
    const renderMap = (
      resource?: Parameters<typeof FabricDiagram>[0]["resource"],
    ) =>
      renderToStaticMarkup(
        createElement(FabricDiagram, { resource, children: null }),
      );
    const routingGrid = (markup: string) =>
      markup.match(
        /<g class="fpga-map-drawing".*?(?=<g class="fpga-block fpga-block--memory")/s,
      )?.[0];
    const baseline = routingGrid(renderMap());

    expect(baseline).toContain('data-highlight="blank"');
    for (const resource of [
      "Logic",
      "LUTs",
      "BRAM",
      "DSP",
      "CLBs + DSPs",
      "BRAM + DSP",
      "Clock",
    ] as const) {
      const markup = renderMap(resource);

      expect(routingGrid(markup)).toBe(baseline);
      expect(markup).not.toContain('class="fpga-measurement-guide"');
    }
  });

  it("plots board measurements on logarithmic scales and omits unavailable readings", () => {
    const chart = renderToStaticMarkup(
      createElement(MeasurementChart, {
        series: campaignMeasurements,
        overview: true,
      }),
    );

    expect(chart).toContain('data-logarithmic="true"');
    expect(chart).toContain('Experiments <span aria-hidden="true">→');
    expect(chart).not.toContain("fpga-measurements-tick");
    expect(
      campaignMeasurements.points.every(({ value }) => value !== null),
    ).toBe(true);
    expect(
      campaignMeasurements.points.find(
        ({ experiment }) => experiment === latestMeasuredFabric.experiment,
      )?.value,
    ).toBeTruthy();
    const omitted = new Set(["14", "15", "16", "17", "27", "32", "79", "116"]);
    expect(
      campaignMeasurements.points.some(({ experiment }) =>
        omitted.has(experiment),
      ),
    ).toBe(false);
    const timeAxis =
      chart.match(/data-metric="ttftMs"><b>ms<\/b>(.*?)<\/div>/)?.[1] ?? "";
    const [one, ten, hundred] = Array.from(
      timeAxis.matchAll(/top:([\d.]+)%/g),
      ([, position]) => Number(position),
    );
    expect(one - ten).toBeCloseTo(ten - hundred);
    expect(chart).not.toMatch(/(?:NaN|Infinity)%/);
    expect(chart.match(/class="fpga-measurements-point/g)).toHaveLength(
      campaignMeasurements.points.reduce(
        (count, { value }) =>
          count +
          (value
            ? Object.values(value).filter((reading) => reading != null).length
            : 0),
        0,
      ),
    );
  });

  it("adds points without moving or dropping the previously revealed experiments", () => {
    const { points } = campaignMeasurements;
    const stages = [
      "measuring-inference",
      "measure-token-loop",
      "measure-finish-sooner",
      "measure-feed-the-lanes",
      "measure-move-to-ddr",
      "measure-ddr-recovery",
      "measure-ddr-final",
      "outlook-trends",
    ];
    const revealed = stages.map((scene) =>
      points.filter(revealCampaignMeasurements(scene)),
    );
    expect(revealed[0].map(({ experiment }) => experiment)).toEqual([
      "Baseline",
    ]);
    expect(revealed[1].map(({ experiment }) => experiment)).toEqual([
      "Baseline",
      "1",
      "2",
    ]);
    for (const [index, earlier] of revealed.slice(0, -1).entries()) {
      expect(revealed[index + 1]).toEqual(expect.arrayContaining(earlier));
    }
    expect(revealed.at(-1)).toEqual(points);

    const chart = renderToStaticMarkup(
      createElement(MeasurementChart, {
        series: campaignMeasurements,
        step: points.findIndex(({ experiment }) => experiment === "5"),
        reveal: revealCampaignMeasurements("measure-finish-sooner"),
      }),
    );
    const laterTrial = points.findIndex(
      ({ experiment }) => experiment === "56",
    );
    const laneTrial = points.findIndex(({ experiment }) => experiment === "50");

    expect(chart).toContain(
      `--x:${experimentPosition(laterTrial, points.length)}`,
    );
    expect(chart).not.toContain(
      `--x:${experimentPosition(laneTrial, points.length)}`,
    );
  });

  it("shades just the newly revealed experiments in the three earlier sections", () => {
    const { points } = campaignMeasurements;
    const earlierScenes = [
      "measuring-inference",
      "measure-token-loop",
      "measure-finish-sooner",
      "measure-feed-the-lanes",
    ];

    for (const [index, scene] of earlierScenes.slice(1).entries()) {
      const previous = revealCampaignMeasurements(earlierScenes[index]);
      const reveal = revealCampaignMeasurements(scene);
      const strips = highlightCampaignMeasurements(scene).filter(
        ({ active }) => active,
      );
      const shaded = strips.flatMap(({ firstIndex, lastIndex }) =>
        points.slice(firstIndex, lastIndex + 1),
      );

      expect(shaded).toEqual(
        points.filter(
          (point, pointIndex) =>
            reveal(point, pointIndex) && !previous(point, pointIndex),
        ),
      );
      expect(strips.length).toBeGreaterThanOrEqual(index === 0 ? 1 : 2);
    }

    for (const scene of [
      "measuring-inference",
      "measure-move-to-ddr",
      "measure-ddr-recovery",
      "measure-ddr-final",
      "outlook-trends",
    ]) {
      expect(
        highlightCampaignMeasurements(scene).some(({ active }) => active),
      ).toBe(false);
    }
  });

  it("marks the DDR4 phase from the Experiment 58 point onward", () => {
    const { points } = campaignMeasurements;
    const start = points.findIndex(({ experiment }) => experiment === "58");
    const renderChart = (step?: number) =>
      renderToStaticMarkup(
        createElement(MeasurementChart, {
          series: campaignMeasurements,
          step,
        }),
      );

    expect(renderChart(start - 1)).toContain('data-ddr4-active="false"');
    expect(renderChart(start)).toContain(
      'class="fpga-measurements-cursor" data-hidden="true"',
    );
    expect(renderChart(start + 1)).toContain(
      'class="fpga-measurements-cursor" data-hidden="false"',
    );
    for (const step of [start, points.length - 1]) {
      expect(renderChart(step)).toContain('data-ddr4-active="true"');
    }
    for (const step of [start - 1, start, points.length - 1]) {
      const chart = renderChart(step);
      expect(chart).toContain(
        `--ddr4-start:${experimentPosition(start, points.length)}`,
      );
      expect(chart).toContain(
        'class="fpga-measurements-ddr4-label">Weights + KV<br/>cache in DDR4</span>',
      );
    }
  });

  it("retains Experiment 45's archived energy estimate and Experiment 56's longer reading", () => {
    const energyFor = (experiment: string) =>
      campaignMeasurements.points.find(
        (point) => point.experiment === experiment,
      )?.value?.joulesPerToken;

    expect(energyFor("45")).toBeCloseTo(0.000871674, 10);
    expect(energyFor("56")).toBeCloseTo(0.00023107, 10);
  });

  it("compares the starting circuit and Experiment 146 on a single closing profile", () => {
    expect(featuredExperiments["measure-ddr-final"].point).toBe(
      finalTinyTransformerMeasurement.experiment,
    );
    const closing = renderToStaticMarkup(
      createElement(MeasuredProfile, { closing: true }),
    );
    const opening = renderToStaticMarkup(createElement(MeasuredProfile));
    const lecture = renderToStaticMarkup(
      createElement(ProfilePlot, { comparison: true, title: "Experiment 24" }),
    );
    const shape = /<polygon class="kv-profile-after" points="[^"]+"/;

    expect(closing).toContain(
      "KV260 FPGA · Starting circuit and Experiment 146",
    );
    expect(closing).toContain(
      "First token 156.9 ms to 4 ms. Decode speed 205 tokens/s to 7,267 tokens/s. Energy efficiency 49.7 tokens/J to 1,680 tokens/J.",
    );
    expect(closing.match(/<svg\b/g)).toHaveLength(1);
    expect(closing).toContain('class="kv-profile-before"');
    expect(opening).toMatch(shape);
    expect(closing.match(shape)?.[0]).toBe(opening.match(shape)?.[0]);
    expect(opening).toContain(
      "First token. Decode speed. Energy efficiency. Memory bandwidth. Weight capacity",
    );
    expect(opening).not.toContain('class="kv-profile-value"');
    expect(lecture).toContain("Decode speed 205 tokens/s to 1,222 tokens/s");
  });

  it("keeps the FPGA map in animated scenes after the network introduction", () => {
    const start = scenes.findIndex((scene) => scene.key === "neuron-map");
    expect(start).toBeGreaterThan(0);
    for (const scene of scenes.slice(0, start + 1)) {
      const deviceRecap = ["pins", "memory-roles", "our-board"].includes(
        scene.key,
      );
      expect(isLaterScene(scene.key), scene.key).toBe(deviceRecap);
    }
    for (const scene of scenes
      .slice(start + 1)
      .filter(
        (item) =>
          item.group !== 6 && !closingSceneKeys.some((key) => key === item.key),
      )) {
      expect(isLaterScene(scene.key), scene.key).toBe(true);
      expect(
        Boolean(continuationFor(scene.key) || applicationFor(scene.key)),
        scene.key,
      ).toBe(true);
    }
    expect(continuationFor("block-ram")?.world).toBeUndefined();
    expect(continuationFor("arithmetic-blocks")?.world).toBeUndefined();
  });

  it("uses the address order AB and selects exactly one stored answer", () => {
    expect(answers.AND).toEqual([0, 0, 0, 1]);
    expect(answers.XOR).toEqual([0, 1, 1, 0]);
    expect(answers.OR).toEqual([0, 1, 1, 1]);
    for (const a of [0, 1] as const) {
      for (const b of [0, 1] as const) {
        expect(lookup("AND", a, b)).toBe(a & b);
        expect(lookup("OR", a, b)).toBe(a | b);
        expect(lookup("XOR", a, b)).toBe(a ^ b);
        for (const c of [0, 1] as const)
          expect(combined(a, b, c)).toBe((a & b) ^ c);
      }
    }
  });

  it("rewrites only the two changed answers, then reads OR without altering storage", () => {
    const original = [...answers.AND];
    let stored = answers.AND;
    expect(changedAnswers(stored, answers.OR)).toEqual([1, 2]);

    stored = writeAnswer(stored, 1, 1);
    expect(stored).toEqual([0, 1, 0, 1]);
    expect(answers.AND).toEqual(original);
    expect(changedAnswers(stored, answers.OR)).toEqual([2]);
    expect(stored[2]).toBe(0);

    stored = writeAnswer(stored, 2, 1);
    expect(changedAnswers(stored, answers.OR)).toEqual([]);
    const held = [...stored];
    for (const a of [0, 1] as const) {
      for (const b of [0, 1] as const) {
        expect(stored[2 * a + b]).toBe(a | b);
        expect(stored).toEqual(held);
      }
    }

    expect(changedAnswers(stored, answers.AND)).toEqual([1, 2]);
    expect(() => writeAnswer(stored, -1, 0)).toThrow();
    expect(() => writeAnswer(stored, 4, 0)).toThrow();
    expect(() => writeAnswer(stored, 1.5, 0)).toThrow();
  });

  it("captures both register inputs from the pre-edge state, including wrap-around", () => {
    expect(capturePair({ a: 3, b: 0 })).toEqual({ a: 4, b: 3 });
    expect(capturePair({ a: 15, b: 14 })).toEqual({ a: 0, b: 15 });
    expect(capturePair(capturePair({ a: 3, b: 0 }))).toEqual({ a: 5, b: 4 });
  });

  it("keeps registered PWM aligned with the newly captured count for every supported width", () => {
    for (let width = 0; width <= 16; width++) {
      let state = initialPulse(width);
      let high = 0;
      for (let interval = 0; interval < 32; interval++) {
        expect(state.count).toBe(interval % 16);
        expect(state.output).toBe(Number(state.count < width));
        high += state.output;
        state = pulseEdge(state);
      }
      expect(high).toBe(width * 2);
    }
  });

  it("applies pending width only at wrap, without comparing against the old width", () => {
    let state = initialPulse(4);
    for (let i = 0; i < 7; i++) state = pulseEdge(state);
    state = requestWidth(state, 16);
    expect(state.width).toBe(4);
    for (let i = 0; i < 8; i++) {
      state = pulseEdge(state);
      expect(state.width).toBe(4);
    }
    expect(state.count).toBe(15);
    state = pulseEdge(state);
    expect(state).toMatchObject({
      count: 0,
      width: 16,
      pending: 16,
      output: 1,
    });
    state = requestWidth(state, 0);
    for (let i = 0; i < 16; i++) state = pulseEdge(state);
    expect(state).toMatchObject({ count: 0, width: 0, output: 0 });
    expect(() => requestWidth(state, 17)).toThrow();
    expect(() => requestWidth(state, -1)).toThrow();
    expect(() => requestWidth(state, 1.5)).toThrow();
  });

  it("distributes every pixel to exactly one tile without changing row order", () => {
    for (const frame of [0, 1]) {
      const pixels = videoFrame(frame);
      const tiles = [0, 1, 2, 3].map((tile) => videoTile(pixels, tile));
      expect(
        tiles.every(
          (tile) => tile.length === 8 && tile.every((row) => row.length === 4),
        ),
      ).toBe(true);
      expect(
        pixels.map((_, row) => tiles.flatMap((tile) => tile[row])),
      ).toEqual(pixels);
    }
  });

  it("holds the displayed picture while receiving and arranging the next one", () => {
    expect([0, 1, 2].map((step) => videoStep(step).displayed)).toEqual([
      null,
      null,
      null,
    ]);
    expect([3, 4, 5, 6].map((step) => videoStep(step).displayed)).toEqual([
      0, 0, 0, 0,
    ]);
    expect(videoStep(7)).toEqual({ phase: 3, incoming: 1, displayed: 1 });
    expect(videoFrame(0)).not.toEqual(videoFrame(1));
    expect(videoFrame(2)).toEqual(videoFrame(0));
  });

  it("labels the setup budget by whether the path meets its deadline", () => {
    expect(timingBudget(7)).toMatchObject({ slack: -1, passes: false });
    expect(timingBudget(10)).toMatchObject({ slack: 2, passes: true });
  });

  it("preserves the written answer on hold and makes reverse or skipped scenes deterministic", () => {
    expect(architectureStateFor("stored-bit")).toMatchObject({
      cellValue: 0,
      access: false,
      bits: [0, 0, 0, 1],
    });
    expect(architectureStateFor("write-and-hold")).toMatchObject({
      cellValue: 1,
      access: true,
      bits: [0, 1, 0, 1],
    });
    expect(architectureStateFor("cell-hold")).toMatchObject({
      cellValue: 1,
      access: false,
      bits: [0, 1, 0, 1],
    });
    expect(architectureStateFor("lut").bits).toEqual(answers.OR);
    expect(architectureStateFor("stored-bit").bits).toEqual(answers.AND);
  });

  it("captures a result at an edge and holds it when the LUT input changes", () => {
    const ready = architectureStateFor("flip-flop");
    const captured = architectureStateFor("logic-block");
    const held = architectureStateFor("flip-flop-hold");
    expect(ready.bits[address(ready.a, ready.b)]).toBe(1);
    expect(ready).toMatchObject({ q: 0, captured: false });
    expect(captured).toMatchObject({ q: 1, captured: true });
    expect(held.bits[address(held.a, held.b)]).toBe(0);
    expect(held).toMatchObject({ q: 1, captured: true });
    expect(held.bits).toEqual(captured.bits);
    expect(architectureStateFor("clb-output-setting")).toEqual(held);
    expect(architectureStateFor("flip-flop")).toEqual(ready);
  });

  it("changes the selected route separately from the incoming data", () => {
    expect(architectureStateFor("routing-switch")).toMatchObject({
      route: 0,
      incoming: 0,
    });
    const changed = architectureStateFor("routing-change");
    const data = architectureStateFor("routing-input");
    expect(changed).toMatchObject({ route: 1, incoming: 0 });
    expect(data).toMatchObject({ route: 1, incoming: 1 });
    expect(data.bits).toEqual(changed.bits);
  });

  it("adds a sourced measurement point for each step and preserves the paired controls", () => {
    expect(measurements).toHaveLength(measurementScenes.length);
    expect(measurements.map((point) => point.controlStep)).toEqual([
      undefined,
      0,
      1,
      2,
      3,
      4,
      5,
      5,
      7,
      8,
      9,
      10,
      11,
      12,
      12,
    ]);
    expect(measurements[0].runId).toBe(measurements[1].runId);
    const runIds = measurements.slice(1).map(({ runId }) => runId);
    expect(new Set(runIds).size).toBe(runIds.length);
  });

  it("maps every prose scene to one reusable figure group and eleven chapters", () => {
    const keys = scenes.map((scene) => scene.key);
    expect(
      [...new Set([...keys, ...lectureScenes.map(({ key }) => key)])].sort(),
    ).toEqual([...groups.flat()].sort());
    expect(new Set(keys).size).toBe(keys.length);
    expect(measurementScenes).toHaveLength(15);
    expect(chapters).toHaveLength(11);
    expect(keys.indexOf("rule-change")).toBeLessThan(keys.indexOf("why-fpgas"));
    expect(keys.indexOf("why-fpgas")).toBeLessThan(keys.indexOf("why-display"));
    expect(keys.indexOf("why-display")).toBeLessThan(
      keys.indexOf("why-prototype"),
    );
    expect(keys.indexOf("why-prototype")).toBeLessThan(
      keys.indexOf("stored-bit"),
    );
    for (const key of [
      "inside-chip",
      "clb-resources",
      "inside-clb",
      "truth-table",
      "selector",
      "stored-bit",
      "write-and-hold",
      "cell-hold",
      "lut",
      "flip-flop",
      "logic-block",
      "flip-flop-hold",
      "clb-output-setting",
      "routing-grid",
      "routing-switch",
      "routing-change",
      "configuration-map",
      "configuration-source",
      "configuration-distribute",
      "configuration-luts",
      "rule-change",
      "why-fpgas",
      "why-display",
      "why-prototype",
    ]) {
      expect(scenes.find((scene) => scene.key === key)?.group).toBe(0);
    }
    const tourOrder = [
      "why-prototype",
      "inside-chip",
      "clb-resources",
      "inside-clb",
      "truth-table",
      "selector",
      "stored-bit",
      "write-and-hold",
      "cell-hold",
      "lut",
      "flip-flop",
      "logic-block",
      "flip-flop-hold",
      "clb-output-setting",
      "routing-grid",
      "routing-switch",
      "routing-change",
      "configuration-map",
      "configuration-source",
      "configuration-distribute",
      "configuration-luts",
      "clock-network",
      "block-ram",
    ];
    expect(tourOrder.map((key) => keys.indexOf(key))).toEqual(
      tourOrder.map((key) => keys.indexOf(key)).sort((a, b) => a - b),
    );
    const routingIndex = keys.indexOf("routing-change");
    expect(keys.slice(routingIndex, routingIndex + 3)).toEqual([
      "routing-change",
      "configuration-map",
      "configuration-source",
    ]);
    expect(keys).not.toContain("routing-input");
    expect(keys).not.toContain("ip-blocks");
    expect(scenes.find((scene) => scene.key === "stored-bit")?.html).toContain(
      "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/#sand-latch",
    );
    expect(keys.indexOf("arithmetic-blocks")).toBeLessThan(
      keys.indexOf("arithmetic-accumulate"),
    );
    expect(keys.indexOf("arithmetic-accumulate")).toBeLessThan(
      keys.indexOf("arithmetic-save"),
    );
    expect(keys.indexOf("arithmetic-save") + 1).toBe(
      keys.indexOf("arithmetic-next"),
    );
    expect(keys.indexOf("arithmetic-next")).toBeLessThan(
      keys.indexOf("memory-roles"),
    );
    expect(keys.indexOf("resource-columns")).toBeLessThan(
      keys.indexOf("neuron-map"),
    );
    expect(keys.indexOf("memory-roles") + 1).toBe(
      keys.indexOf("resource-columns"),
    );
    expect(
      chapters.find((chapter) => chapter.id === "fpga-transformer-cache-map")
        ?.label,
    ).toBe("Running a tiny transformer");
    const neuronChapter = chapters.find(
      (chapter) => chapter.id === "fpga-neuron-map",
    );
    expect(neuronChapter?.label).toBe("Our FPGA’s first neuron");
    expect(
      keys.slice(neuronChapter?.index, keys.indexOf("transformer-cache-map")),
    ).toEqual([
      "neuron-map",
      "network-layers",
      "network-sum",
      "network-products",
      "neuron-hardware",
      "neuron",
      "neuron-next",
    ]);
    expect(keys.slice(keys.indexOf("measuring-inference"))).toEqual([
      "measuring-inference",
      ...Object.keys(featuredExperiments),
      "outlook-trends",
      ...closingSceneKeys,
    ]);
    const lectureKeys = lectureScenes.map(({ key }) => key);
    expect(
      lectureKeys.slice(lectureKeys.indexOf("measuring-inference")),
    ).toEqual([
      ...measurementScenes,
      "measure-ddr-weight",
      "measure-ddr-row",
      "measure-ddr-scores",
      "measure-ddr-prefetch",
      "measure-probability-div",
      "measure-feedforward-multiply",
      "measure-norm-multiply",
      "measure-norm-share",
      "measure-projection-reads",
      "measure-value-pair",
      "measure-clock-rate",
      ...Object.keys(campaignComparisons),
      "outlook-trends",
      ...closingSceneKeys,
    ]);
    const clockStep = measurementStepFor("measure-clock-rate");
    expect(measurementStepFor("measure-down-row-pair")).toBe(clockStep + 1);
    for (const [key, { number }] of Object.entries(campaignComparisons)) {
      const scene = lectureScenes.find((item) => item.key === key);
      expect(scene?.html.startsWith(`<h3>${number}. `)).toBe(true);
    }
    expect(keys).not.toContain("final-profile");
    expect(keys).not.toContain("final-profile-notes");
    expect(keys).not.toContain("built-in-timers");
    expect(keys).not.toContain("cpu-and-fpga");
    expect(
      scenes.find((scene) => scene.key === "outlook-trends")?.html,
    ).toMatch(/^<h3>.+<\/h3>/);
    const profiles = renderToStaticMarkup(
      createElement(ChipComparisonProfiles, {
        compact: true,
        measurement: finalTinyTransformerMeasurement,
      }),
    );
    expect(profiles.match(/<small>\(placeholder\)<\/small>/g)).toHaveLength(3);
    expect(profiles).toContain("<figcaption>KV260 FPGA</figcaption>");
    expect(profiles).toContain(
      "First token 4 ms. Decode speed 7,267 tokens/s. Energy efficiency 1,680 tokens/J.",
    );
    expect(chapters.at(-1)).toMatchObject({
      id: "fpga-measuring-inference",
      label: "Measuring inference on the KV260",
    });
    expect(
      keys.slice(
        keys.indexOf("transformer-cache-map"),
        keys.indexOf("measuring-inference"),
      ),
    ).toEqual([
      "transformer-cache-map",
      "transformer-cache",
      "token-journey",
      "our-board",
      "board-request",
    ]);
    expect(
      scenes.find((scene) => scene.key === "transformer-cache")?.html,
    ).toContain("the same weighted sum we saw in the neuron example");
    expect(scenes.every((scene) => !scene.html.includes("[@"))).toBe(true);
  });
});
