import { create } from "zustand";
import { persist } from "zustand/middleware";

/* Where the selection is kept; other tabs watch it for changes. */
export const WORKSPACE_SELECTION_KEY = "gradiated-workspace-selection";

interface WorkspaceSelectionState {
  organizationId: string;
  workspaceId: string;
  selectOrganization: (organizationId: string) => void;
  selectWorkspace: (workspaceId: string) => void;
  reset: () => void;
}

export const useWorkspaceSelection = create<WorkspaceSelectionState>()(
  persist(
    (set) => ({
      organizationId: "",
      workspaceId: "",
      selectOrganization: (organizationId) =>
        set({ organizationId, workspaceId: "" }),
      selectWorkspace: (workspaceId) => set({ workspaceId }),
      reset: () => set({ organizationId: "", workspaceId: "" }),
    }),
    { name: WORKSPACE_SELECTION_KEY },
  ),
);
