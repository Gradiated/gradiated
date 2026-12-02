import { StrictMode } from "react";
import type { ReactElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App";
import "./analytics";
import "./legacy.css";
import "./tailwind.css";

const root = document.getElementById("root");

if (!root) throw new Error("The React root element is missing.");

const mount = async (): Promise<void> => {
  let renderPapers: ((slug?: string) => ReactElement) | undefined;

  if (window.location.pathname.startsWith("/papers")) {
    const { PapersRouteView } = await import("./pages/PapersRoutes");
    renderPapers = (slug?: string) => <PapersRouteView slug={slug} />;
  }

  const app = (
    <StrictMode>
      <App renderPapers={renderPapers} />
    </StrictMode>
  );

  if (root.hasChildNodes()) hydrateRoot(root, app);
  else createRoot(root).render(app);
};

void mount();
