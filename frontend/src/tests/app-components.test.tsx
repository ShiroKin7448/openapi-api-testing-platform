import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TRIGGER_LABEL, formatDateTime, formatRelative, formatDuration } from '@/components/uiUtils';
import { apiErrorCode, apiErrorMessage } from '@/api/errors';
import { useAuthStore } from '@/store/useAuthStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { PageHeader, EmptyState, ErrorBlock, MethodBadge } from '@/components/ui';
import JsonEditor from '@/components/JsonEditor';
import ExportMenu from '@/components/ExportMenu';
import OpenAPIImport from '@/components/OpenAPIImport';
import NotificationChannels from '@/components/NotificationChannels';
import { reportsApi } from '@/api/reports.api';
import { openapiApi } from '@/api/openapi.api';
import { notificationsApi } from '@/api/notifications.api';

vi.mock('@/api/reports.api', () => ({
  reportsApi: {
    download: vi.fn(),
    openHtml: vi.fn(),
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

  it('manages active workspace id', () => {
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBeNull();
    useWorkspaceStore.getState().setActiveWorkspace('ws-99');
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('ws-99');
    useWorkspaceStore.getState().reset();
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBeNull();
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
