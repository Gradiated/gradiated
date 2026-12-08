export const MAX_MCP_REQUEST_BYTES = 1024 * 1024;
export const MCP_REQUEST_LIMIT =
  "The complete MCP request is limited to 1 MiB.";

export const MAX_INLINE_RECORDS = 1_000;
export const MAX_CONTEXT_CHARACTERS = 128_000;
export const inlineRecordsMessage = `Send at most ${MAX_INLINE_RECORDS} inline records per MCP call. Use smaller batches, an upload ID, or grad datasets push for larger inputs.`;
export const contextMessage = `recipe.context_text is limited to ${MAX_CONTEXT_CHARACTERS} characters in MCP. Use grad runs plan or grad train for larger contexts.`;

export const hasRecipeContext = (name: string) =>
  name === "grad_runs_plan" || name === "grad_runs_create";

export const trainingInputLimitError = (
  name: string,
  { records, recipe }: Record<string, unknown>,
): string | undefined => {
  if (
    name === "grad_datasets_push" &&
    Array.isArray(records) &&
    records.length > MAX_INLINE_RECORDS
  )
    return inlineRecordsMessage;

  if (
    hasRecipeContext(name) &&
    recipe &&
    typeof recipe === "object" &&
    "context_text" in recipe
  ) {
    const text = recipe.context_text;
    if (
      typeof text === "string" &&
      text.length > MAX_CONTEXT_CHARACTERS &&
      Array.from(text).length > MAX_CONTEXT_CHARACTERS
    )
      return contextMessage;
  }
  return undefined;
};
