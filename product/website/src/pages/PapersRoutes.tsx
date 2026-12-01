import type { ReactElement } from "react";
import { paperBySlug, papers } from "../papers";
import { NotFoundPage } from "./NotFoundPage";
import { PaperDetailPage, PapersIndexPage } from "./PapersPages";

export const PapersRouteView = ({ slug }: { slug?: string }): ReactElement => {
  if (!slug) return <PapersIndexPage items={papers} />;
  const paper = paperBySlug(slug);
  if (!paper) return <NotFoundPage />;
  return <PaperDetailPage items={papers} paper={paper} />;
};

export default PapersRouteView;
