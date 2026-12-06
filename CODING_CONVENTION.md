# Quy ước lập trình và Kiểm soát chất lượng (Coding Convention)

Tài liệu này quy định các tiêu chuẩn kỹ thuật thống nhất mà nhóm phát triển áp dụng trên toàn bộ mã nguồn của dự án (`backend/`, `frontend/`, `shared/`), được kiểm tra tự động thông qua TypeScript (`strict: true`) và ESLint (`--max-warnings 0`).

---

## 1. Cấu trúc phân tầng và Tổ chức thư mục

### 1.1. Backend (`backend/src/`)
- **`routes/*.routes.ts`**: Chỉ định nghĩa endpoint, gắn middleware xác thực (`requireAuth` hoặc `requireApiToken`), giới hạn tần suất (`rateLimit`) và kiểm tra đầu vào (`validateRequest`). Không viết logic nghiệp vụ tại route.
- **`controllers/*.controller.ts`**: Tiếp nhận request đã qua validation, kiểm tra quyền truy cập workspace/project, gọi service xử lý và trả response theo format chuẩn `{ success: true, data }` hoặc chuyển lỗi sang `next(error)`.
- **`services/*.service.ts`**: Chứa toàn bộ logic nghiệp vụ, truy vấn Prisma, xử lý hàng đợi BullMQ/Redis và tính toán chỉ số.
- **`middlewares/`**: Middleware dùng chung (`requireAuth`, `requireApiToken`, `validateRequest`, `openapiUpload`, `rateLimit`, `requestCorrelation`, `errorHandler`).
- **`validation/api.schemas.ts`**: Tập trung toàn bộ schema Zod kiểm tra `params`, `query`, `body` với `.strict()` nhằm từ chối trường không khai báo.
- **`shared/types/`**: Chứa các kiểu dữ liệu dùng chung giữa Backend và Frontend (được ánh xạ qua alias `@shared/types`).

### 1.2. Frontend (`frontend/src/`)
- **`api/*.api.ts`**: Tách toàn bộ lời gọi Axios REST/SSE ra khỏi component giao diện, dùng chung instance HTTP và bộ dịch lỗi `apiErrorMessage`.
- **`components/`**: Chỉ xuất React components trong các file `.tsx` (đảm bảo tương thích Vite React Fast Refresh). Các hàm tiện ích thuần túy (`formatDateTime`, `formatDuration`, hằng số `TRIGGER_LABEL`) tách sang `components/uiUtils.ts`.
- **`pages/`**: Màn hình ứng dụng sử dụng TanStack Query (`useQuery` / `useMutation`) quản lý server state; không tính toán logic nghiệp vụ nặng ở component.
- **`store/`**: Trạng thái phiên làm việc toàn cục với Zustand (`useAuthStore`, `useWorkspaceStore`, `useThemeStore`).

---

## 2. Quy ước đặt tên (Naming Convention)

| Đối tượng | Quy tắc | Ví dụ thực tế trong dự án |
| :--- | :--- | :--- |
| File Backend service / route / controller | `kebab-case.<layer>.ts` | `test-schedule.service.ts`, `ci.routes.ts`, `report.controller.ts` |
| File Test Backend | `*.test.ts` trong `backend/src/tests/` | `features-v2.test.ts`, `v2.api.test.ts`, `system.e2e.test.ts` |
| File Component / Page React | `PascalCase.tsx` | `DependencyGraphView.tsx`, `AnalyticsDashboard.tsx` |
| File Hook / API / Utility Frontend | `camelCase.ts` | `useCurrentRole.ts`, `testruns.api.ts`, `uiUtils.ts` |
| Class, Interface, Type, Enum | `PascalCase` | `ContractValidatorService`, `RunReport`, `WorkspaceRole` |
| Hàm, biến, tham số | `camelCase` | `diffNormalizedDocuments`, `analyzeRiskWithDetails` |
| Hằng số cấu hình | `UPPER_SNAKE_CASE` | `OPENAPI_UPLOAD_LIMIT`, `MAX_DATASET_ROWS`, `SCHEDULE_TIMEZONE` |
| Tham số/biến cố tình bỏ qua | Tiền tố `_` | `_req`, `_res` (áp dụng theo rule `@typescript-eslint/no-unused-vars`) |

---

## 3. Tiêu chuẩn TypeScript và ESLint (Bắt buộc 0 lỗi, 0 cảnh báo)

1. **Strict TypeScript (`"strict": true`)**:
   - Bật ở cả `backend/tsconfig.json` và `frontend/tsconfig.json` (`noUnusedLocals`, `noUnusedParameters` ở Frontend).
2. **Cấm dùng kiểu `any` (`@typescript-eslint/no-explicit-any: "error"`)**:
   - Mọi dữ liệu JSON động phải nhận kiểu `unknown`, sau đó thu hẹp kiểu an toàn qua type guard (`asRecord`, `typeof`, `Array.isArray`) hoặc schema Zod.
3. **Không để biến/import thừa (`@typescript-eslint/no-unused-vars: "error"`)**.
4. **Không sử dụng ký tự trắng/BOM bất thường (`no-irregular-whitespace: "error"`)**:
   - Nếu cần UTF-8 BOM cho file CSV/JSON xuất ra, phải viết tường minh bằng chuỗi escape `'\uFEFF'`.
5. **Kiểm soát log ở Frontend (`no-console`)**:
   - Cấm `console.log` ở mã nguồn Frontend; chỉ cho phép `console.warn` và `console.error` khi thật sự cần thiết.
6. **Không để sót chỉ thị bỏ qua kiểm tra kiểu (`@typescript-eslint/ban-ts-comment`)**:
   - Không dùng `@ts-ignore`; ưu tiên định nghĩa kiểu đầy đủ.
7. **Lệnh kiểm tra bắt buộc trước khi tạo Pull Request**:
   - `npm run lint --workspace frontend` (`--max-warnings 0`)
   - `npm run lint --workspace backend` (`--max-warnings 0`)
   - `npm run build --workspace backend && npm run build --workspace frontend`

---

## 4. Xử lý lỗi, Ghi log và Bảo mật

1. **Chuỗi lỗi thống nhất**:
   - Mọi lỗi nghiệp vụ ném ra dưới dạng `AppError(message, statusCode, isOperational, code)` và được tập trung xử lý tại `errorHandler.ts` — không trả stack trace ra ngoài HTTP response.
   - Luồng bất đồng bộ trong controller phải bọc `try { ... } catch (error) { next(error); }`.
2. **An toàn dữ liệu và Secret**:
   - Tuyệt đối **không hardcode** mật khẩu, JWT secret, encryption key, SMTP password hay webhook/API token trong mã nguồn hoặc commit lên Git. Mọi cấu hình nhạy cảm đọc từ biến môi trường (`.env`, bị loại trừ trong `.gitignore`) và có `.env.example` làm mẫu.
   - Biến môi trường dự án (trừ `BASE_URL`) và đích thông báo Webhook phải được mã hóa bằng **AES-256-GCM** trước khi lưu PostgreSQL và che (`********` / `targetHint`) khi trả về API.
   - Mật khẩu hash bằng `bcrypt`; Project API Token chỉ trả plaintext một lần lúc tạo và chỉ lưu hash **SHA-256** trong CSDL.
3. **An toàn mạng và Đầu vào**:
   - Không dùng `eval` hay `new Function` (kể cả khi đánh giá Custom Assertions — sử dụng parser đệ quy tự viết).
   - Mọi yêu cầu HTTP ra bên ngoài từ worker phải đi qua `ssrfHttpAgent` / `ssrfHttpsAgent` (`maxRedirects: 0`) và không bật giải `$ref` ngoại tuyến trong parser OpenAPI (`resolve: { http: false, external: false }`).
4. **Structured Logging**:
   - Backend log dạng JSON kèm `requestId` (`requestCorrelation`), `testRunId`, `testCaseId`; **tuyệt đối không log** token, mật khẩu, biến môi trường bí mật hay response body chứa dữ liệu nhạy cảm.

---

## 5. Quy ước Git và Quy trình Review

- **Branching**: Phát triển tính năng/sửa lỗi trên nhánh riêng (VD: `feat/...`, `fix/...`, `chore/...`), không commit trực tiếp hàng loạt lên `main` nếu chưa kiểm tra.
- **Commit Message**: Theo chuẩn Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`), mô tả rõ phạm vi thay đổi.
- **Pull Request**: Mở PR vào `main`, bảo đảm pipeline CI (Lint, Build, Test, Secret Scan) đạt trạng thái xanh và có review chéo giữa các thành viên trước khi merge.
