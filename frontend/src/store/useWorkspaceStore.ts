import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface WorkspaceState {
  activeWorkspaceId: string | null;
  environmentByProject: Record<string, string>;
  setActiveWorkspace: (workspaceId: string) => void;
  setProjectEnvironment: (projectId: string, environmentId: string) => void;
  reset: () => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(persist(
  (set) => ({
    activeWorkspaceId: null,
    environmentByProject: {},
    setActiveWorkspace: (activeWorkspaceId) => set({ activeWorkspaceId }),
    setProjectEnvironment: (projectId, environmentId) => set((state) => ({
      environmentByProject: { ...state.environmentByProject, [projectId]: environmentId },
    })),
    reset: () => set({ activeWorkspaceId: null, environmentByProject: {} }),
  }),
  { name: 'workspace-storage' },
));
