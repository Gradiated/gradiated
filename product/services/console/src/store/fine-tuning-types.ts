import type { components } from "@/api/schema";

type Schemas = components["schemas"];
export type TaskRow = Schemas["Task"];
export type VersionView = Schemas["TaskVersion"];
