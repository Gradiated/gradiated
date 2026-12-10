import { Plus, X } from "@/components/pixel-icons";
import { useId } from "react";

import { SegmentedControl } from "@/components/segmented-control";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  newQuestion,
  parseState,
  QUESTION_TYPES,
  type DecisionDraft,
  type DecisionOption,
  type DecisionQuestion,
  type DraftProblems,
} from "@/lib/decision";

export const DecisionEditor = ({
  draft,
  problems,
  candidates,
  onChange,
  onRun,
}: {
  draft: DecisionDraft;
  problems: DraftProblems;
  // Set for a router: the models it was trained to choose between.
  candidates?: readonly string[] | undefined;
  onChange: (draft: DecisionDraft) => void;
  onRun: () => void;
}) => {
  const updateQuestion = (id: string, patch: Partial<DecisionQuestion>) =>
    onChange({
      ...draft,
      questions: draft.questions.map((question) =>
        question.id === id ? { ...question, ...patch } : question,
      ),
    });

  return (
    <div className="space-y-5">
      <StateField
        value={draft.state}
        problem={problems.state}
        router={candidates !== undefined}
        onChange={(state) => onChange({ ...draft, state })}
        onRun={onRun}
      />
      {candidates ? (
        <RouterCandidates
          candidates={candidates}
          question={draft.questions[0]}
          problem={
            draft.questions[0] && problems.questions[draft.questions[0].id]
          }
          onChange={(options) =>
            draft.questions[0]
              ? updateQuestion(draft.questions[0].id, { options })
              : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-medium">Questions</h2>
            <span className="text-xs text-muted-foreground">
              All questions share the state
            </span>
          </div>
          {draft.questions.map((question, index) => (
            <QuestionEditor
              key={question.id}
              index={index}
              question={question}
              problem={problems.questions[question.id]}
              onChange={(patch) => updateQuestion(question.id, patch)}
              onRemove={() =>
                onChange({
                  ...draft,
                  questions: draft.questions.filter(
                    ({ id }) => id !== question.id,
                  ),
                })
              }
            />
          ))}
          {problems.form ? <FieldError>{problems.form}</FieldError> : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              onChange({
                ...draft,
                questions: [...draft.questions, newQuestion()],
              })
            }
          >
            <Plus />
            Add question
          </Button>
        </div>
      )}
    </div>
  );
};

const StateField = ({
  value,
  problem,
  router,
  onChange,
  onRun,
}: {
  value: string;
  problem: string | undefined;
  router: boolean;
  onChange: (value: string) => void;
  onRun: () => void;
}) => {
  const id = useId();
  const kind = value.trim() ? parseState(value).kind : undefined;

  return (
    <Field data-invalid={Boolean(problem)}>
      <div className="flex items-baseline justify-between gap-3">
        <FieldLabel htmlFor={id}>{router ? "Messages" : "State"}</FieldLabel>
        {kind ? (
          <span className="text-xs text-muted-foreground">
            Sent as {kind === "json" ? "JSON" : "text"}
          </span>
        ) : null}
      </div>
      <Textarea
        id={id}
        value={value}
        spellCheck={false}
        aria-invalid={Boolean(problem)}
        placeholder={
          router
            ? '[{"role": "user", "content": "…"}]'
            : "Text, or a JSON object or array"
        }
        className="max-h-96 min-h-36 font-mono text-xs leading-5"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onRun();
          }
        }}
      />
      {problem ? (
        <FieldError>{problem}</FieldError>
      ) : (
        <FieldDescription className="text-xs">
          {router
            ? "The chat messages you would send to your LLM. The router picks which candidate to send them to."
            : "What the model decides about. JSON objects and arrays are sent as JSON; anything else as text."}
        </FieldDescription>
      )}
    </Field>
  );
};

const RouterCandidates = ({
  candidates,
  question,
  problem,
  onChange,
}: {
  candidates: readonly string[];
  question: DecisionQuestion | undefined;
  problem: string | undefined;
  onChange: (options: DecisionOption[]) => void;
}) => {
  const offered = new Set(question?.options.map(({ name }) => name));

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Candidates</legend>
      <p className="text-xs text-muted-foreground">
        Offer a subset to see how the router chooses among fewer models.
      </p>
      <div className="grid gap-2">
        {candidates.map((candidate) => (
          <label
            key={candidate}
            className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <Checkbox
              checked={offered.has(candidate)}
              onCheckedChange={(checked) =>
                onChange(
                  candidates
                    .filter((name) =>
                      name === candidate ? checked === true : offered.has(name),
                    )
                    .map((name) => ({ name, description: "" })),
                )
              }
            />
            <span className="min-w-0 truncate font-mono text-xs">
              {candidate}
            </span>
          </label>
        ))}
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
    </fieldset>
  );
};

const QuestionEditor = ({
  index,
  question,
  problem,
  onChange,
  onRemove,
}: {
  index: number;
  question: DecisionQuestion;
  problem: string | undefined;
  onChange: (patch: Partial<DecisionQuestion>) => void;
  onRemove: () => void;
}) => {
  const nameId = useId();
  const instructionsId = useId();
  const label = question.name.trim() || `Question ${index + 1}`;

  return (
    <fieldset
      aria-label={label}
      className="space-y-3 rounded-lg border bg-background p-3"
    >
      <div className="flex items-center gap-2">
        <label htmlFor={nameId} className="sr-only">
          Name of {label}
        </label>
        <Input
          id={nameId}
          value={question.name}
          placeholder="name"
          aria-invalid={Boolean(problem)}
          className="h-8 min-w-0 flex-1 font-mono text-xs"
          data-1p-ignore="true"
          autoComplete="off"
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
        >
          <X />
        </Button>
      </div>
      <SegmentedControl
        label={`Type of ${label}`}
        className="w-full"
        value={question.type}
        options={QUESTION_TYPES}
        onValueChange={(type) => onChange({ type })}
      />
      <div>
        <label htmlFor={instructionsId} className="sr-only">
          Instructions for {label}
        </label>
        <Textarea
          id={instructionsId}
          value={question.instructions}
          placeholder={
            question.type === "noul"
              ? "The yes/no question, such as: Is the customer asking for a refund?"
              : "Instructions (optional)"
          }
          className="min-h-10 text-sm"
          rows={1}
          onChange={(event) => onChange({ instructions: event.target.value })}
        />
      </div>
      {question.type === "choice" ? (
        <OptionsEditor
          label={label}
          options={question.options}
          onChange={(options) => onChange({ options })}
        />
      ) : question.type === "score" ? (
        <LevelsEditor
          label={label}
          levels={question.levels}
          onChange={(levels) => onChange({ levels })}
        />
      ) : null}
      {problem ? <FieldError>{problem}</FieldError> : null}
    </fieldset>
  );
};

const OptionsEditor = ({
  label,
  options,
  onChange,
}: {
  label: string;
  options: DecisionOption[];
  onChange: (options: DecisionOption[]) => void;
}) => {
  const set = (index: number, patch: Partial<DecisionOption>) =>
    onChange(
      options.map((option, position) =>
        position === index ? { ...option, ...patch } : option,
      ),
    );

  return (
    <div className="space-y-1.5">
      {options.map((option, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            aria-label={`Option ${index + 1} of ${label}`}
            value={option.name}
            placeholder="option"
            className="h-8 w-28 shrink-0 font-mono text-xs"
            data-1p-ignore="true"
            autoComplete="off"
            onChange={(event) => set(index, { name: event.target.value })}
          />
          <Input
            aria-label={`Description of option ${index + 1} of ${label}`}
            value={option.description}
            placeholder="Description (optional)"
            className="h-8 min-w-0 flex-1 text-xs"
            onChange={(event) =>
              set(index, { description: event.target.value })
            }
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove option ${index + 1} of ${label}`}
            disabled={options.length === 1}
            onClick={() =>
              onChange(options.filter((_, position) => position !== index))
            }
          >
            <X />
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="xs"
        onClick={() => onChange([...options, { name: "", description: "" }])}
      >
        <Plus />
        Add option
      </Button>
    </div>
  );
};

const LevelsEditor = ({
  label,
  levels,
  onChange,
}: {
  label: string;
  levels: string[];
  onChange: (levels: string[]) => void;
}) => (
  <div className="space-y-1.5">
    {levels.map((level, index) => (
      <div key={index} className="flex items-center gap-2">
        <span className="w-5 text-right font-mono text-xs text-muted-foreground">
          {index}
        </span>
        <Input
          aria-label={`Level ${index} of ${label}`}
          value={level}
          placeholder={index === 0 ? "Lowest level" : "Next level"}
          className="h-8 min-w-0 flex-1 text-xs"
          onChange={(event) =>
            onChange(
              levels.map((entry, position) =>
                position === index ? event.target.value : entry,
              ),
            )
          }
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove level ${index} of ${label}`}
          disabled={levels.length === 1}
          onClick={() =>
            onChange(levels.filter((_, position) => position !== index))
          }
        >
          <X />
        </Button>
      </div>
    ))}
    <Button variant="ghost" size="xs" onClick={() => onChange([...levels, ""])}>
      <Plus />
      Add level
    </Button>
  </div>
);
