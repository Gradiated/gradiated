import { memo } from "react";
import "./article-opening.css";

/* The title and byline are in the page's hero, so the opening keeps only what
   follows the source's <h1>. */
export const ArticleOpening = memo(
  ({ className, html }: { className?: string; html: string }) => (
    <div
      className={
        className ? `sand-article-opening ${className}` : "sand-article-opening"
      }
      dangerouslySetInnerHTML={{
        __html: html.replace(/<h1[\s\S]*?<\/h1>/, ""),
      }}
    />
  ),
);
