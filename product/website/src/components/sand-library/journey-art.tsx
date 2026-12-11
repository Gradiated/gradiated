import type { ReactElement } from "react";
import type { StoryArt } from "../design";
import { SandCircuitArtwork } from "../design/SandCircuitArtwork";
import { ChipLayersArtwork } from "./ChipLayersArtwork";

const SAND_OVERVIEW_PATH =
  "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/";
const FPGA_PATH = "/library/sand-to-thought/fpga/";

/* Journeys with a poster show it; the rest keep their live illustration. */
export const JOURNEY_ART: Record<string, StoryArt> = {
  "/library/sand-to-thought/fabricating-a-transistor/": {
    tall: "/brand/library/print-transistor.webp",
  },
};

/* What a live cover shows, for the label on its focusable frame. */
export const journeyIllustrationLabel = (path: string): string =>
  path === SAND_OVERVIEW_PATH
    ? "Sand grains form a dune, then gather into a neural network on hover or keyboard focus. Each layer’s sand rearranges in turn."
    : path === FPGA_PATH
      ? "Sand grains gather into an FPGA’s blocks and wiring on hover or keyboard focus."
      : "Sand grains gather into the layers of a chip on hover or keyboard focus.";

export const JourneyIllustration = ({
  path,
}: {
  path: string;
}): ReactElement =>
  path === SAND_OVERVIEW_PATH ? (
    <SandCircuitArtwork />
  ) : (
    <ChipLayersArtwork variant={path === FPGA_PATH ? "fpga" : "chip"} />
  );
