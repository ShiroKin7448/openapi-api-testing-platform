import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { TRIGGER_LABEL, formatDateTime, formatRelative, formatDuration } from '@/components/uiUtils';
import { apiErrorCode, apiErrorMessage } from '@/api/errors';
import { useAuthStore } from '@/store/useAuthStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { PageHeader, EmptyState, ErrorBlock, MethodBadge } from '@/components/ui';
import JsonEditor from '@/components/JsonEditor';
import ExportMenu from '@/components/ExportMenu';
import OpenAPIImport from '@/components/OpenAPIImport';
import NotificationChannels from '@/components/NotificationChannels';
import TestCaseTable from '@/components/TestCaseTable';
import RunCompare from '@/pages/RunCompare';
import { reportsApi } from '@/api/reports.api';
import { shouldRetryQuery, showErrorToast } from '@/api/queryClient';
import toast from 'react-hot-toast';
import { openapiApi } from '@/api/openapi.api';
import { notificationsApi } from '@/api/notifications.api';
import { testcasesApi } from '@/api/testcases.api';
import { testrunsApi } from '@/api/testruns.api';

vi.mock('@/api/reports.api', () => ({
  reportsApi: {
    download: vi.fn(),
    openHtml: vi.fn(),
    compare: vi.fn(),
  },
}));

vi.mock('@/api/testcases.api', () => ({
  testcasesApi: {
    bulkStatus: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/api/testruns.api', () => ({
  testrunsApi: {
    list: vi.fn(),
  },
}));

vi.mock('@/api/openapi.api', () => ({
  openapiApi: {
    importFile: vi.fn(),
    importRaw: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    endpoints: vi.fn(),
    flow: vi.fn(),
  },
}));

vi.mock('@/api/notifications.api', () => ({
  notificationsApi: {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    test: vi.fn(),
  },
}));

describe('uiUtils formatting helpers', () => {
  it('formats durations across ms, seconds, and nullish values', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(undefined)).toBe('—');
    expect(formatDuration(450)).toContain('450');
    expect(formatDuration(2500)).toContain('2.5');
  });

  it('formats dates and relative timestamps safely', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('2026-12-01T10:30:00.000Z')).not.toBe('—');
    expect(formatRelative(null)).toBe('—');
    expect(formatRelative(new Date().toISOString())).toBeTruthy();
  });

  it('exposes trigger labels map', () => {
    expect(Object.keys(TRIGGER_LABEL).length).toBeGreaterThan(0);
  });
});

describe('api error helpers', () => {
  it('extracts error code and safe fallback message', () => {
    expect(apiErrorCode(new Error('network'))).toBeUndefined();
    expect(apiErrorMessage(new Error('network'), 'Fallback message')).toBe('Fallback message');

    const axiosLike = {
      isAxiosError: true,
      response: {
        status: 400,
        data: {
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Sai thông tin',
          },
        },
      },
    };
    expect(apiErrorCode(axiosLike)).toBe('INVALID_CREDENTIALS');
    expect(apiErrorMessage(axiosLike, 'Fallback')).toBeTruthy();
  });
});

describe('Zustand stores', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    useWorkspaceStore.getState().reset();
  });

  it('manages auth token and user lifecycle', () => {
    const mockUser = {
      id: 'user-1',
      email: 'tester@example.com',
      name: 'QA Tester',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    useAuthStore.getState().setAuth('jwt-token-1', mockUser);
    expect(useAuthStore.getState().token).toBe('jwt-token-1');
    expect(useAuthStore.getState().user?.email).toBe('tester@example.com');

    useAuthStore.getState().setUser({ ...mockUser, name: 'Updated QA' });
    expect(useAuthStore.getState().user?.name).toBe('Updated QA');

    useAuthStore.getState().logout();
    expect(useAuthStore.getState().token).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('manages active workspace id and persisted per-project environment selection', () => {
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBeNull();
    useWorkspaceStore.getState().setActiveWorkspace('ws-99');
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('ws-99');
    useWorkspaceStore.getState().setProjectEnvironment('proj-1', 'env-staging');
    expect(useWorkspaceStore.getState().environmentByProject['proj-1']).toBe('env-staging');
    useWorkspaceStore.getState().reset();
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBeNull();
    expect(useWorkspaceStore.getState().environmentByProject).toEqual({});
  });
});

describe('Shared UI components', () => {
  it('renders PageHeader, EmptyState, MethodBadge, and handles ErrorBlock retry', () => {
    const onRetry = vi.fn();
    render(
      <div>
        <PageHeader title="Tổng quan dự án" description="Mô tả thử nghiệm" eyebrow="OpenAPI 3.0" />
        <EmptyState title="Không có dữ liệu" description="Hãy thêm bản ghi mới" />
        <MethodBadge method="POST" />
        <ErrorBlock message="Lỗi kết nối máy chủ" onRetry={onRetry} />
      </div>
    );

    expect(screen.getByText('Tổng quan dự án')).toBeInTheDocument();
    expect(screen.getByText('Mô tả thử nghiệm')).toBeInTheDocument();
    expect(screen.getByText('Không có dữ liệu')).toBeInTheDocument();
    expect(screen.getByText('POST')).toBeInTheDocument();
    expect(screen.getByText('Lỗi kết nối máy chủ')).toBeInTheDocument();

    const retryBtn = screen.getByRole('button');
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('JsonEditor component', () => {
  it('displays value, binding highlights, and fires onChange', () => {
    const onChange = vi.fn();
    const { container } = render(
      <JsonEditor
        value={'{\n  "userId": "{{createdId}}"\n}'}
        originalValue={'{\n  "userId": "default"\n}'}
        onChange={onChange}
      />
    );

    expect(container.textContent).toContain('{{createdId}}');
    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    if (textarea) {
      fireEvent.change(textarea, { target: { value: '{"userId":"123"}' } });
      expect(onChange).toHaveBeenCalledWith('{"userId":"123"}');
    }
  });
});

describe('ExportMenu component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('triggers HTML preview and file download options', async () => {
    vi.mocked(reportsApi.openHtml).mockResolvedValue(undefined);
    vi.mocked(reportsApi.download).mockResolvedValue(undefined);

    render(<ExportMenu runId="run-abc-123" />);
    const toggleBtn = screen.getByRole('button');
    fireEvent.click(toggleBtn);

    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(2);

    fireEvent.click(buttons[1]);
    await waitFor(() => {
      expect(reportsApi.openHtml).toHaveBeenCalled();
    });

    fireEvent.click(toggleBtn);
    const reopenedButtons = screen.getAllByRole('button');
    const junitBtn = reopenedButtons.find((btn) => btn.textContent?.toLowerCase().includes('junit'));
    expect(junitBtn).toBeDefined();
    if (junitBtn) {
      fireEvent.click(junitBtn);
      await waitFor(() => {
        expect(reportsApi.download).toHaveBeenCalledWith('run-abc-123', 'junit');
      });
    }
  });
});

describe('OpenAPIImport component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates invalid file types and submits raw OpenAPI spec', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onSuccess = vi.fn();
    const onClose = vi.fn();

    vi.mocked(openapiApi.importRaw).mockResolvedValue({
      specId: 'spec-1',
      version: '1.0.0',
      endpointCount: 1,
      endpoints: [],
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <OpenAPIImport
          projectId="proj-1"
          projectName="Petstore"
          onSuccess={onSuccess}
          onClose={onClose}
        />
      </QueryClientProvider>
    );

    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();
    if (fileInput) {
      const invalidFile = new File(['plain text'], 'notes.txt', { type: 'text/plain' });
      fireEvent.change(fileInput, { target: { files: [invalidFile] } });
      expect(openapiApi.importFile).not.toHaveBeenCalled();
    }

    const rawTabBtn = screen.getAllByRole('button').find((btn) =>
      btn.textContent?.toLowerCase().includes('json') || btn.textContent?.toLowerCase().includes('dán')
    );
    expect(rawTabBtn).toBeDefined();
    if (rawTabBtn) {
      fireEvent.click(rawTabBtn);
    }

    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    if (textarea) {
      fireEvent.change(textarea, {
        target: { value: '{"openapi":"3.0.0","info":{"title":"Test","version":"1.0.0"},"paths":{}}' },
      });
    }

    const submitBtn = screen.getAllByRole('button').find((btn) =>
      btn.getAttribute('type') === 'submit' || btn.textContent?.toLowerCase().includes('nạp')
    );
    expect(submitBtn).toBeDefined();
    if (submitBtn) {
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(openapiApi.importRaw).toHaveBeenCalledWith(
          'proj-1',
          '{"openapi":"3.0.0","info":{"title":"Test","version":"1.0.0"},"paths":{}}',
          'json'
        );
      });
      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledTimes(1);
      });
    }
  });

  it('fills sample OpenAPI YAML when clicking quick example button', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <OpenAPIImport
          projectId="proj-1"
          projectName="Petstore"
          onSuccess={vi.fn()}
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    );

    const sampleBtn = screen.getByRole('button', { name: /Dùng đặc tả mẫu/i });
    fireEvent.click(sampleBtn);

    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    expect(textarea?.value).toContain('openapi: 3.0.3');
    expect(textarea?.value).toContain('http://127.0.0.1:8080');
  });
});

describe('NotificationChannels component', () => {
  it('shows inline setup hints per platform and event presets', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NotificationChannels projectId="proj-1" canManage />
      </QueryClientProvider>
    );

    expect(screen.getByText(/Discord → Chỉnh sửa kênh/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(notificationsApi.list).toHaveBeenCalledWith('proj-1');
    });

    const platformSelect = screen.getByLabelText(/Nền tảng/i);
    fireEvent.change(platformSelect, { target: { value: 'TELEGRAM' } });
    expect(screen.getByText(/@BotFather/i)).toBeInTheDocument();

    const allRunsBtn = screen.getByRole('button', { name: /Mọi lượt chạy/i });
    fireEvent.click(allRunsBtn);
    await waitFor(() => {
      const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
      expect(checkboxes.some((box) => box.checked)).toBe(true);
    });
  });
});

describe('TestCaseTable bulk filter and status actions', () => {
  it('DEF-17: filters by NON_VALID / DELETE method, selects all filtered rows, and triggers bulk DISABLED', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const endpointsById = new Map([
      ['ep-post', { method: 'POST', path: '/users' }],
      ['ep-del', { method: 'DELETE', path: '/users/{id}' }],
    ]);
    const mockCases = [
      { id: 'c1', endpointId: 'ep-post', name: 'Valid create user', type: 'VALID', status: 'READY', enabled: true, payload: {}, assertions: [], updatedAt: '2026-12-12T00:00:00.000Z' },
      { id: 'c2', endpointId: 'ep-post', name: 'Negative missing email', type: 'NEGATIVE', status: 'READY', enabled: true, payload: {}, assertions: [], updatedAt: '2026-12-12T00:00:00.000Z' },
      { id: 'c3', endpointId: 'ep-del', name: 'Valid delete user', type: 'VALID', status: 'READY', enabled: true, payload: {}, assertions: [], updatedAt: '2026-12-12T00:00:00.000Z' },
    ];

    render(
      <QueryClientProvider client={queryClient}>
        <TestCaseTable projectId="proj-1" cases={mockCases as never[]} endpointsById={endpointsById} />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Sai & Biên/i }));
    expect(screen.getByText('Negative missing email')).toBeInTheDocument();
    expect(screen.queryByText('Valid create user')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Method DELETE/i }));
    expect(screen.getByText('Valid delete user')).toBeInTheDocument();
    expect(screen.queryByText('Negative missing email')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Chọn tất cả \(1\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Tạm tắt/i }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^Tạm tắt$/ })).toHaveLength(2);
    });
    const confirmButtons = screen.getAllByRole('button', { name: /^Tạm tắt$/ });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(testcasesApi.bulkStatus).toHaveBeenCalledWith(['c3'], 'DISABLED');
    });
  });
});

describe('RunCompare baseline selection', () => {
  it('DEF-16: prefers latest COMPLETED run as baseline A instead of an intermediate FAILED run', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(testrunsApi.list).mockResolvedValue([
      { id: 'run-head-failed', projectId: 'proj-1', environmentId: 'env-1', status: 'FAILED', createdAt: '2026-12-12T03:00:00.000Z', startTime: null, endTime: null, triggerType: 'MANUAL', totalTests: 2 } as never,
      { id: 'run-mid-failed', projectId: 'proj-1', environmentId: 'env-1', status: 'FAILED', createdAt: '2026-12-12T02:00:00.000Z', startTime: null, endTime: null, triggerType: 'MANUAL', totalTests: 2 } as never,
      { id: 'run-base-completed', projectId: 'proj-1', environmentId: 'env-1', status: 'COMPLETED', createdAt: '2026-12-12T01:00:00.000Z', startTime: null, endTime: null, triggerType: 'MANUAL', totalTests: 2 } as never,
    ]);
    vi.mocked(reportsApi.compare).mockResolvedValue({
      base: { id: 'run-base-completed', status: 'COMPLETED', triggerType: 'MANUAL', createdAt: '2026-12-12T01:00:00.000Z', startTime: null, summary: { passRate: 100, passed: 2, executed: 2, contractViolations: 0 } },
      head: { id: 'run-head-failed', status: 'FAILED', triggerType: 'MANUAL', createdAt: '2026-12-12T03:00:00.000Z', startTime: null, summary: { passRate: 50, passed: 1, executed: 2, contractViolations: 1 } },
      thresholdPercent: 20,
      counts: { NEW_FAILURE: 0, FIXED: 0, STILL_FAILING: 0, STILL_PASSING: 1, ADDED: 1, REMOVED: 0, performanceRegressions: 0, performanceImprovements: 0 },
      cases: [{ key: 'POST /orders::Valid', name: 'Valid order', method: 'POST', path: '/orders', type: 'VALID', change: 'ADDED', base: null, head: { status: 'FAILED', responseStatus: 500, executionTimeMs: 12 }, headErrors: ['HTTP 500'] }],
      endpoints: [],
    } as never);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/projects/proj-1/runs/compare']}>
          <Routes>
            <Route path="/projects/:projectId/runs/compare" element={<RunCompare />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(reportsApi.compare).toHaveBeenCalledWith('proj-1', 'run-base-completed', 'run-head-failed', 20);
    });
    expect(await screen.findByText(/1 ca đang thất bại ở lượt B/i)).toBeInTheDocument();
    expect(screen.getByText('Valid order')).toBeInTheDocument();
  });
});

describe('queryClient rate-limit protection', () => {
  it('does not retry 429 or non-retryable 4xx statuses, and caps transient retries at 2', () => {
    const makeErr = (status: number) => ({ isAxiosError: true, response: { status } });
    for (const status of [400, 401, 403, 404, 422, 429]) {
      expect(shouldRetryQuery(0, makeErr(status))).toBe(false);
    }
    expect(shouldRetryQuery(0, makeErr(503))).toBe(true);
    expect(shouldRetryQuery(1, makeErr(503))).toBe(true);
    expect(shouldRetryQuery(2, makeErr(503))).toBe(false);
    expect(shouldRetryQuery(0, new Error('Network error'))).toBe(true);
  });

  it('deduplicates error toasts using error code id', () => {
    const toastSpy = vi.spyOn(toast, 'error').mockReturnValue('toast-id');
    const rateErr = {
      isAxiosError: true,
      response: {
        status: 429,
        data: { error: { code: 'TOO_MANY_REQUESTS', message: 'Quá nhiều yêu cầu. Vui lòng chậm lại.' } },
      },
    };
    showErrorToast(rateErr, 'Fallback');
    showErrorToast(rateErr, 'Fallback');
    expect(toastSpy).toHaveBeenCalledTimes(2);
    expect(toastSpy).toHaveBeenNthCalledWith(1, 'Quá nhiều yêu cầu. Vui lòng chậm lại.', { id: 'api-error-TOO_MANY_REQUESTS' });
    expect(toastSpy).toHaveBeenNthCalledWith(2, 'Quá nhiều yêu cầu. Vui lòng chậm lại.', { id: 'api-error-TOO_MANY_REQUESTS' });
    toastSpy.mockRestore();
  });
});
