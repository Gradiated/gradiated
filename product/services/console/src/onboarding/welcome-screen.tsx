import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { DitheredVideo } from "@/onboarding/dithered-video";
import { Mascot } from "@/onboarding/mascot";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { PixelIcon } from "@/onboarding/pixel-icon";
import { Stage, useStageTheme } from "@/onboarding/stage";

/* The first sign-in: the intro plays centred on the page as dithered pixel
   art, fades out as it lands on the G, and the welcome rises in underneath
   it as it goes. Later visits go straight to the welcome. */

const INTRO_SRC = "/brand/intro.mp4";
const INTRO_CELLS = 135; // 4px pixels at 540px
const FADE_START_S = 5.4; // the fade takes 0.8s, so it is gone by 6.2s
const FADE_MS = 800;

const introKey = (userId: string) => `gradiated:intro-seen:${userId}`;

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Phase = "playing" | "fading" | "done";

type JourneyState = "done" | "current" | "todo";

export const Journey = ({
  steps,
}: {
  steps: { label: string; state: JourneyState }[];
}) => (
  <ol aria-label="Getting started" className="journey">
    {steps.map((step) => (
      <li
        aria-current={step.state === "current" ? "step" : undefined}
        data-state={step.state}
        key={step.label}
      >
        <span className="journey-mark">
          {step.state === "done" ? (
            <PixelIcon name="check" />
          ) : (
            <PixelIcon name={step.state === "current" ? "progress" : "ring"} />
          )}
        </span>
        {step.label}
        {step.state === "done" ? (
          <span className="sr-only"> (done)</span>
        ) : step.state === "current" ? (
          <span className="sr-only"> (in progress)</span>
        ) : null}
      </li>
    ))}
  </ol>
);

export const WelcomeScreen = ({
  userId,
  name,
  organizationDone = false,
  onStart,
  onSkip,
}: {
  userId: string;
  name: string | null;
  organizationDone?: boolean;
  onStart: () => void;
  onSkip: () => void;
}) => {
  const [phase, setPhase] = useState<Phase>(() =>
    window.localStorage.getItem(introKey(userId)) || reducedMotion()
      ? "done"
      : "playing",
  );
  const theme = useStageTheme();

  const fade = () => setPhase((now) => (now === "playing" ? "fading" : now));

  useEffect(() => {
    if (phase === "playing") window.localStorage.setItem(introKey(userId), "1");
    if (phase !== "fading") return;
    const timer = setTimeout(() => setPhase("done"), FADE_MS);
    return () => clearTimeout(timer);
  }, [phase, userId]);

  const first = name?.trim().split(/\s+/)[0];
  const entered = phase !== "playing";

  return (
    <Stage
      home={false}
      footer={false}
      overlay={
        phase === "done" ? null : (
          <div
            aria-hidden
            className="intro"
            data-fading={phase === "fading" || undefined}
            data-theme={theme}
            onClick={fade}
          >
            <DitheredVideo
              cells={INTRO_CELLS}
              ink={theme === "light" ? "#09090b" : "#ffffff"}
              onEnd={fade}
              onTime={(seconds) => {
                if (seconds >= FADE_START_S) fade();
              }}
              paper={theme === "light" ? "#e6e7e9" : "#000000"}
              src={INTRO_SRC}
            />
          </div>
        )
      }
    >
      <div className="welcome" data-entered={entered || undefined}>
        <Mascot pose="welcome" />
        <h1 className="welcome-title">
          {first ? `${first}, welcome to` : "Welcome to"}
        </h1>
        <span aria-label="Gradiated" className="welcome-wordmark" role="img" />
        <p className="welcome-lede">
          Let&rsquo;s post-train some models! By the time you&rsquo;re done with
          this onboarding you will have learned how the Grad SDK helps in
          building small and powerful custom models.
        </p>
        <Journey
          steps={[
            { label: "Account creation", state: "done" },
            {
              label: "Organization setup",
              state: organizationDone ? "done" : "current",
            },
            {
              label: "Training a model",
              state: organizationDone ? "current" : "todo",
            },
          ]}
        />
        <div className="welcome-actions">
          <Button onClick={onStart}>
            Get started
            <PixelArrow />
          </Button>
          <button className="stage-link" onClick={onSkip} type="button">
            Skip for now
            <PixelArrow />
          </button>
        </div>
      </div>
    </Stage>
  );
};
