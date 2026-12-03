import { memo } from "react";
import "./article-opening.css";

export const ArticleOpening = memo(
  ({
    author,
    readingMinutes,
    className,
    html,
  }: {
    author?: string;
    readingMinutes?: number;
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
          () =>
            `</h1><p class="sand-article-byline">${escapedAuthor}${readingMinutes ? ` · ${readingMinutes} min read` : ""}</p>`,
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
