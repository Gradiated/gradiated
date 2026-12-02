import { memo } from "react";
import "./article-opening.css";

export const ArticleOpening = memo(
  ({
    author,
    className,
    html,
  }: {
    author?: string;
    className?: string;
    html: string;
  }) => {
    const escapedAuthor = author
      ?.replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");

    const markup = escapedAuthor
      ? html.replace(
          "</h1>",
          () => `</h1><p class="sand-article-byline">${escapedAuthor}</p>`,
        )
      : html;

    return (
      <div
        className={
          className
            ? `sand-article-opening ${className}`
            : "sand-article-opening"
        }
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    );
  },
);
