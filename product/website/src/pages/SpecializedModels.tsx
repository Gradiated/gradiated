import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Arrow } from "../components/design";
import { POST_TRAINING_LOGIN_URL } from "../urls";

type Reveal = "static" | "waiting" | "shown";

export const SpecializedModels = (): ReactElement => {
  const ref = useRef<HTMLElement>(null);
  const [reveal, setReveal] = useState<Reveal>("static");

  useEffect(() => {
    const section = ref.current;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!section || still.matches || !("IntersectionObserver" in window))
      return;

    // Only hidden once script is running, so the section never stays blank.
    setReveal("waiting");

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;

        setReveal("shown");
        observer.disconnect();
      },
      { rootMargin: "0px 0px -20% 0px" },
    );

    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      aria-labelledby="specialized-title"
      className="gr-specialized"
      data-reveal={reveal}
      ref={ref}
    >
      <div className="gr-specialized-lead">
        <div aria-hidden="true" className="gr-specialized-icons">
          <img
            alt=""
            className="gr-specialized-icon gr-specialized-icon--back"
            decoding="async"
            height={160}
            src="/brand/home/icon-linden-1.webp"
            width={160}
          />
          <img
            alt=""
            className="gr-specialized-icon gr-specialized-icon--front"
            decoding="async"
            height={160}
            src="/brand/home/icon-sdk.webp"
            width={160}
          />
        </div>

        <h2 className="gr-display gr-specialized-title" id="specialized-title">
          Train small and specialized models
        </h2>

        <div className="gr-specialized-actions">
          <a
            className="gr-button gr-button--main"
            href={POST_TRAINING_LOGIN_URL}
          >
            Start Research <Arrow />
          </a>
        </div>
      </div>

      <p className="gr-body gr-specialized-copy">
        Most of the work software hands to a model is limited by context, not
        intelligence. A small model trained on your past decisions beats a
        frontier model that has never seen them, at a fraction of the cost.
        Post&#8209;training is hard to get right the first time, so we're
        building tools to make it easier, and we can train the model for you.
        Either way, your data stays in your storage, the weights are yours, and
        if a request fails, the SDK falls back to your current provider.
      </p>
    </section>
  );
};
