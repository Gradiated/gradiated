import type { Meta } from "@storybook/react-vite";

import { articles } from "../../articles";
import { SAND_TO_THOUGHT_URL } from "../../urls";
import {
  DARK_THEME,
  MOBILE_VIEWPORT,
  pageMeta,
  type WebsitePageStory,
} from "../page-story";

const editorialArticle =
  articles.find((article) => article.layout !== "journey") ?? articles[0];
const journeyArticle =
  articles.find((article) => article.layout === "journey") ?? articles[0];

const meta: Meta = {
  ...pageMeta,
  title: "Pages/Article",
  args: { path: editorialArticle.path },
};

export default meta;

export const Editorial: WebsitePageStory = {};

export const EditorialMobile: WebsitePageStory = {
  globals: MOBILE_VIEWPORT,
};

export const EditorialDark: WebsitePageStory = {
  globals: DARK_THEME,
};

export const SandLibrary: WebsitePageStory = {
  args: { path: SAND_TO_THOUGHT_URL },
};

export const SandLibraryMobile: WebsitePageStory = {
  args: { path: SAND_TO_THOUGHT_URL },
  globals: MOBILE_VIEWPORT,
};

export const JourneyArticle: WebsitePageStory = {
  args: { path: journeyArticle.path },
};

export const JourneyArticleMobile: WebsitePageStory = {
  args: { path: journeyArticle.path },
  globals: MOBILE_VIEWPORT,
};
