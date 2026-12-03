import { Children, isValidElement } from "react";
import type { ReactElement, ReactNode } from "react";

type StepProps = { children: ReactNode; title: string };

export const DocsStep = ({ children }: StepProps): ReactElement => (
  <>{children}</>
);

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const DocsSteps = ({
  children,
}: {
  children: ReactNode;
  id?: string;
}): ReactElement => {
  const steps = Children.toArray(children).filter(
    (child): child is ReactElement<StepProps> =>
      isValidElement<StepProps>(child),
  );

  return (
    <div className="gr-doc-steps">
      <ol className="gr-doc-steps-list">
        {steps.map((step, index) => {
          const { title } = step.props;
          const anchor = slugify(title);

          return (
            <li className="gr-doc-step" key={title}>
              <h3 className="gr-doc-heading gr-doc-step-title" id={anchor}>
                <span className="gr-doc-step-number">{index + 1}</span>
                {title}
                <a
                  aria-label={`Link to ${title}`}
                  className="gr-doc-anchor"
                  href={`#${anchor}`}
                >
                  #
                </a>
              </h3>
              <div className="gr-doc-step-body">{step.props.children}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
