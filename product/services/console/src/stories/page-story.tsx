import NiceModal from "@ebay/nice-modal-react";
import { QueryClientProvider, useIsFetching } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { useState } from "react";

import { Toaster } from "@/components/ui/sonner";
import { createStoryQueryClient } from "@/stories/query-client";
import { createConsoleRouter } from "@/router";
import { usePlaygroundStore } from "@/store/playground";

const Ready = () => {
  const fetching = useIsFetching();

  return <span hidden data-story-ready={fetching === 0} />;
};

export const Page = ({ path }: { path: string }) => {
  const [queryClient] = useState(() => {
    // The playground conversation persists to localStorage across stories.
    usePlaygroundStore.getState().reset();
    return createStoryQueryClient();
  });
  const [router] = useState(() =>
    createConsoleRouter(createMemoryHistory({ initialEntries: [path] })),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <NiceModal.Provider>
        <RouterProvider router={router} />
        <Toaster />
        <Ready />
      </NiceModal.Provider>
    </QueryClientProvider>
  );
};

export const pageMeta = {
  component: Page,
  // Key by story so switching stories never reuses another story's cache or state.
  render: (args, { id }) => <Page key={id} {...args} />,
  play: async ({ canvasElement, parameters }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("heading", { level: 1 }, { timeout: 10000 });

    if (parameters.taskTab) {
      const tab = await canvas.findByRole(
        "tab",
        { name: parameters.taskTab },
        { timeout: 10000 },
      );
      await userEvent.click(tab);
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }

    const body = within(canvasElement.ownerDocument.body);

    if (parameters.nameField) {
      const input = await canvas.findByRole("textbox", {
        name: parameters.nameField,
      });
      await expect(input).toHaveAttribute("data-1p-ignore", "true");
      await expect(input).toHaveAttribute("autocomplete", "off");
    }

    if (parameters.members) {
      await canvas.findByText("morgan@acme.com", {}, { timeout: 10000 });
    }

    if (parameters.invite) {
      await userEvent.click(
        await canvas.findByRole("button", { name: /Invite/ }),
      );
      await userEvent.type(
        await body.findByRole("textbox", { name: "Email addresses" }),
        "morgan@acme.com, casey@acme.com",
      );
      await body.findByRole("button", { name: "Send 2 invitations" });
    }

    if (parameters.memberActions) {
      await userEvent.click(
        await canvas.findByRole("button", {
          name: `Actions for ${parameters.memberActions}`,
        }),
      );
      await body.findByRole("menuitem", { name: /Remove from/ });
    }

    if (parameters.createScope) {
      const workspace = parameters.createScope === "workspace";
      await userEvent.click(
        await canvas.findByRole("button", {
          name: workspace ? "Workspace menu" : "Account menu",
        }),
      );
      if (!workspace)
        await userEvent.hover(
          await body.findByRole("menuitem", { name: "Change organization" }),
        );
      await userEvent.click(
        await body.findByRole("menuitem", {
          name: workspace ? "Add workspace" : "Add organization",
        }),
      );
      const input = await body.findByRole("textbox", {
        name: workspace ? "Workspace name" : "Organization name",
      });
      await expect(input).toHaveAttribute("data-1p-ignore", "true");
      await expect(input).toHaveAttribute("name", "scopeLabel");
      await userEvent.type(input, workspace ? "Production" : "Acme Inc");
    }

    if (parameters.createApiKey) {
      const create = await canvas.findByRole("button", {
        name: "Create API key",
      });
      await waitFor(() => expect(create).toBeEnabled());
      await userEvent.click(create);
      const name = await body.findByRole("textbox", { name: "Name" });
      await expect(name).toHaveAttribute("data-1p-ignore", "true");
      await userEvent.type(name, "Production");
    }

    if (parameters.logDetail) {
      await userEvent.click(
        await canvas.findByRole("button", { name: /^storyboo/ }),
      );
      await body.findByRole("heading", { name: "storybook-generation" });
      const model = body.getAllByText("GLM-5.3 Flash", { exact: true }).at(-1);
      await waitFor(() => {
        const icon = model?.parentElement?.querySelector("img");
        expect(icon?.complete && icon.naturalWidth > 0).toBe(true);
      });
    }

    if (
      parameters.playground === "conversation" ||
      parameters.playground === "unavailable"
    ) {
      const message = await canvas.findByRole("textbox", { name: "Message" });
      await waitFor(() => expect(message).toBeEnabled());
      await userEvent.type(message, "Write a haiku about fast inference.");
      await userEvent.click(
        canvas.getByRole("button", { name: "Send message" }),
      );
    }

    if (parameters.playground === "conversation") {
      await canvas.findByText(/tok\/s/, {}, { timeout: 10000 });
      await canvas.findByText(/before the thought ends/);
      await canvas.findByText("list_tasks");
    }

    if (parameters.playground === "mcp") {
      await userEvent.click(
        await canvas.findByRole("button", { name: "MCP servers" }),
      );
      await body.findByText("2 tools");
      await body.findByRole("switch", { name: "Use Gradiated" });
    }

    if (parameters.playground === "unavailable") {
      await canvas.findByText(
        "The playground is unavailable in an archived workspace or a suspended organization.",
      );
    }

    if (parameters.playground === "models") {
      const model = await canvas.findByRole("combobox", { name: "Model" });
      await waitFor(() => expect(model).toBeEnabled());
      await userEvent.click(model);
      await body.findByRole("group", { name: "Your models" });
      await body.findByRole("option", { name: "example/support-assistant" });
    }

    if (
      parameters.playground === "decision" ||
      parameters.playground === "decision-failure"
    ) {
      const decide = await canvas.findByRole(
        "button",
        { name: "Decide" },
        { timeout: 10000 },
      );
      await waitFor(() => expect(decide).toBeEnabled());
      await userEvent.click(decide);
    }

    if (parameters.playground === "decision") {
      const answers = await canvas.findByRole("region", { name: "Answers" });
      await within(answers).findByRole(
        "region",
        { name: "category" },
        { timeout: 10000 },
      );
      await within(answers).findByText(/probability of yes/);
      await within(answers).findByText(/on 0–2/);
    }

    if (parameters.playground === "decision-failure") {
      await canvas.findByText(/32,768-token limit/, {}, { timeout: 10000 });
    }

    if (parameters.playground === "decision-problems") {
      await userEvent.click(
        await canvas.findByRole(
          "button",
          { name: "Add question" },
          { timeout: 10000 },
        ),
      );
      await userEvent.click(canvas.getByRole("button", { name: "Decide" }));
      await canvas.findByText("Name the question.");
    }

    if (parameters.playground === "decision-models") {
      const model = await canvas.findByRole("combobox", { name: "Model" });
      await waitFor(() => expect(model).toBeEnabled());
      await userEvent.click(model);
      await body.findByRole("group", { name: "Decision models" });
      await body.findByRole("option", { name: "linden-1" });
      await body.findByRole("option", { name: "example/support-router" });
    }

    if (parameters.playground === "router") {
      await canvas.findByRole(
        "checkbox",
        { name: "anthropic/claude-opus-4-7" },
        { timeout: 10000 },
      );
      await userEvent.click(canvas.getByRole("button", { name: "Route" }));
      await canvas.findByText(/need not sum to 100%/, {}, { timeout: 10000 });
    }

    await waitFor(
      () => {
        expect(
          canvasElement.querySelector("[data-story-ready=true]"),
        ).not.toBeNull();
        expect(
          canvasElement.ownerDocument.body.querySelector(".animate-pulse"),
        ).toBeNull();
        expect(body.queryAllByRole("alert")).toHaveLength(
          ["unavailable", "decision-failure", "decision-problems"].includes(
            parameters.playground,
          )
            ? 1
            : 0,
        );
      },
      { timeout: 10000 },
    );

    if (parameters.modelSelect) {
      await userEvent.click(
        await canvas.findByRole("combobox", { name: parameters.modelSelect }),
      );
      if (parameters.modelSearch) {
        await userEvent.type(
          await body.findByRole("combobox", {
            name: `Search ${parameters.modelSelect.toLowerCase()}`,
          }),
          parameters.modelSearch,
        );
        await waitFor(() =>
          expect(
            body.queryByRole("option", { name: "GPT-6.1 Sol" }),
          ).toBeNull(),
        );
      }
      const option = await body.findByRole("option", {
        name: parameters.modelSearch ? "GPT-4.1 Mini" : "GPT-6.1 Sol",
      });
      await waitFor(() => {
        const icon = option.querySelector("img");
        expect(icon?.complete && icon.naturalWidth > 0).toBe(true);
      });
    }
  },
} satisfies Meta<typeof Page>;

export type PageStory = StoryObj<typeof pageMeta>;
