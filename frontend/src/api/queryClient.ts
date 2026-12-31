import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { apiErrorCode, apiErrorMessage } from './errors';

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 422, 429]);

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const response = error.response;
  if (typeof response !== 'object' || response === null || !('status' in response)) return undefined;
  return typeof response.status === 'number' ? response.status : undefined;
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const status = getHttpStatus(error);
  if (status !== undefined && NON_RETRYABLE_STATUSES.has(status)) return false;
  return failureCount < 2;
}

export function showErrorToast(error: unknown, fallback: string): void {
  const code = apiErrorCode(error) ?? getHttpStatus(error)?.toString();
  const message = apiErrorMessage(error, fallback);
  toast.error(message, code ? { id: `api-error-${code}` } : undefined);
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (query.meta?.disableGlobalError) return;
      showErrorToast(error, 'Đã xảy ra lỗi khi tải dữ liệu.');
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.disableGlobalError) return;
      showErrorToast(error, 'Thao tác không thành công.');
    },
    onSuccess: (_data, _variables, _context, mutation) => {
      if (mutation.meta?.successMessage) {
        toast.success(mutation.meta.successMessage as string);
      }
    }
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: shouldRetryQuery,
      refetchOnWindowFocus: true,
    },
    mutations: { retry: 0 },
  },
});

export const queryKeys = {
  auth: ['auth'] as const,
  me: ['auth', 'me'] as const,
  workspaces: ['workspaces'] as const,
  projects: (workspaceId: string) => ['workspaces', workspaceId, 'projects'] as const,
  project: (projectId: string) => ['projects', projectId] as const,
  projectReadiness: (projectId: string) => ['projects', projectId, 'readiness'] as const,
  environments: (projectId: string) => ['projects', projectId, 'environments'] as const,
  specs: (projectId: string) => ['projects', projectId, 'specs'] as const,
  endpoints: (specId: string) => ['specs', specId, 'endpoints'] as const,
  specFlow: (specId: string) => ['specs', specId, 'flow'] as const,
  projectCases: (projectId: string) => ['projects', projectId, 'test-cases'] as const,
  endpointCases: (endpointId: string) => ['endpoints', endpointId, 'test-cases'] as const,
  projectRuns: (projectId: string) => ['projects', projectId, 'test-runs'] as const,
  run: (runId: string) => ['test-runs', runId] as const,
  runProgress: (runId: string) => ['test-runs', runId, 'progress'] as const,
  runGraph: (runId: string) => ['test-runs', runId, 'graph'] as const,
  runResults: (runId: string) => ['test-runs', runId, 'results'] as const,
  projectAnalytics: (projectId: string, lastRuns: 10 | 30) => ['projects', projectId, 'analytics', lastRuns] as const,
  runAnalytics: (runId: string) => ['test-runs', runId, 'analytics'] as const,
  members: (workspaceId: string) => ['workspaces', workspaceId, 'members'] as const,
  schedules: (projectId: string) => ['projects', projectId, 'schedules'] as const,
  auditLog: (workspaceId: string, page: number) => ['workspaces', workspaceId, 'audit-log', page] as const,
  apiTokens: (projectId: string) => ['projects', projectId, 'api-tokens'] as const,
  notificationChannels: (projectId: string) => ['projects', projectId, 'notification-channels'] as const,
  datasets: (projectId: string) => ['projects', projectId, 'datasets'] as const,
  dataset: (datasetId: string) => ['datasets', datasetId] as const,
  specVersions: (projectId: string) => ['projects', projectId, 'spec-versions'] as const,
  specDiff: (projectId: string, base: string, head: string) => ['projects', projectId, 'spec-versions', 'diff', base, head] as const,
  runCompare: (projectId: string, base: string, head: string, threshold: number) => ['projects', projectId, 'test-runs', 'compare', base, head, threshold] as const,
  maintenance: (projectId: string) => ['projects', projectId, 'maintenance'] as const,
};
