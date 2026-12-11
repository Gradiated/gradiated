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
