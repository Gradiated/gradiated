import { Link } from "@tanstack/react-router";
import { ArrowRight } from "@/components/pixel-icons";

import { Button } from "@/components/ui/button";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";

export const TrainingEmptyState = () => (
  <div className="flex flex-col gap-5 rounded-xl border bg-card p-6 shadow-sm">
    <div className="flex max-w-xl flex-col gap-1.5">
      <h3 className="text-base font-semibold">Train your first model</h3>
      <p className="text-sm leading-6 text-muted-foreground">
        {TRAINING_AVAILABLE
          ? "Follow the quickstart to train a model on your own data, then deploy it here."
          : "No models have been deployed in this workspace yet. Reach out to get started."}
      </p>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {TRAINING_AVAILABLE ? (
        <Button asChild>
          <Link to="/quickstart">
            Open quickstart
            <ArrowRight />
          </Link>
        </Button>
      ) : (
        <Button asChild>
          <a href="mailto:team@gradiated.com?subject=Training%20a%20model">
            Contact us
            <ArrowRight />
          </a>
        </Button>
      )}
    </div>
  </div>
);
