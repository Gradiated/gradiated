export const DEMO_SERVER = "http://127.0.0.1:3999";

export interface DemoState {
  epoch: number;
  signedIn: boolean;
  onboarded: boolean;
  organizationName: string | null;
  organizationSlug: string | null;
  installed: boolean;
  cliSignedIn: boolean;
  dataset: boolean;
  run: "none" | "running" | "completed";
  deployed: boolean;
}

export const INITIAL_STATE: DemoState = {
  epoch: 0,
  signedIn: false,
  onboarded: false,
  organizationName: null,
  organizationSlug: null,
  installed: false,
  cliSignedIn: false,
  dataset: false,
  run: "none",
  deployed: false,
};

let state: DemoState = INITIAL_STATE;

export const demoState = () => state;

export const loadState = async () => {
  const response = await fetch(`${DEMO_SERVER}/state`);
  state = (await response.json()) as DemoState;

  return state;
};

export const patchState = async (patch: Partial<DemoState>) => {
  state = { ...state, ...patch };
  await fetch(`${DEMO_SERVER}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
};
