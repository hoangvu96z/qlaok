# Qlaok — Quét Là OK

Cập nhật theo workspace ngày **24/10/2026**. Nền tảng menu/trang cửa hàng qua QR và mPOS cho F&B, dịch vụ và bán lẻ; gồm web khách hàng, dashboard chủ quán/thu ngân, Super Admin và ứng dụng Expo.

## Bắt đầu cho coding agent

### URL theo môi trường

Cấu hình `ZITADEL_ISSUER_URL` và `ZITADEL_REDIRECT_URI` cho từng môi trường; callback phải được đăng ký trong ứng dụng Zitadel tương ứng. Email xác thực dùng origin của callback đã cấu hình. `AI_BASE_URL` và `AI_API_KEY` đều cần thiết để bật gateway AI. Xem các giá trị mẫu trong `.env.example`.

Khi build mobile, đặt `EXPO_PUBLIC_API_URL` (HTTPS) và `EXPO_PUBLIC_ZITADEL_ISSUER_URL` cùng client ID trong môi trường build. Các biến `EXPO_PUBLIC_*` được nhúng vào bản build và không chứa secret. Thiếu URL hợp lệ sẽ làm cấu hình mobile thất bại thay vì tự gọi production; xem `mobile/.env.example`. Thay đổi những biến này cần build lại ứng dụng mobile.

Các file Nginx và systemd trong `ops/staging` là template. Đặt `QLAOK_PUBLIC_HOST`, `QLAOK_MEDIA_HOST`, `QLAOK_STAGING_APP_ROOT`, sau đó chạy `node ops/staging/render-config.mjs <thư-mục-đầu-ra>` để tạo file cấu hình. Kiểm tra file và chứng chỉ trước khi cài đặt; công cụ không tự sửa service đang chạy.

Workflow staging yêu cầu GitHub Actions variable `STAGING_SSH_HOST` và các secret `STAGING_SSH_PRIVATE_KEY`, `STAGING_SSH_FINGERPRINT`; phải cấu hình variable trước khi push workflow này. Fingerprint vẫn được đối chiếu trước khi SSH.

Workflow production yêu cầu GitHub Actions variable `QLAOK_PRODUCTION_APP_ROOT` là đường dẫn tuyệt đối trên VPS và secret `SSH_HOST`; đặt các giá trị trước khi triển khai workflow mới.

Trên VPS staging, tạo `/etc/qlaok-staging/deploy.env` do root sở hữu, không cho group hoặc người khác ghi, có dòng `QLAOK_STAGING_APP_ROOT=/đường/dẫn/ứng/dụng` với đường dẫn thật. File phải đọc được bởi user deploy và root; script deploy và migration dùng chung giá trị này. Chuẩn bị file trước khi triển khai phiên bản mới.

**Bắt buộc dùng CodeGraph trước khi tìm/đọc/sửa code.** Codex đọc [AGENTS.md](AGENTS.md); AGY/Antigravity đọc [.agents/rules/codegraph.md](.agents/rules/codegraph.md) và [GEMINI.md](GEMINI.md). Rule AGY dùng `trigger: always_on` và nhúng đầy đủ chính sách mỗi lượt. Cấu hình agent: [AGENT_RULES.md](docs/AGENT_RULES.md). Quy trình CodeGraph: [CODEGRAPH_WORKFLOW.md](docs/CODEGRAPH_WORKFLOW.md). Codex có cấu hình GitHub MCP theo project để kiểm tra Actions mà không mở trang web; MCP CLI cần `GITHUB_PAT_TOKEN` trong môi trường user, không lưu token trong repo: [GitHub Actions workflow](docs/GITHUB_ACTIONS_WORKFLOW.md). Supabase MCP được cấu hình theo project cho Codex và AGY, giới hạn đúng project ở chế độ chỉ đọc; xem [hướng dẫn Supabase MCP](docs/SUPABASE_MCP.md).

Codex khởi chạy task code bằng Antigravity qua **AGY event runner** để nhận trạng thái tool/test/file theo JSON stream trong lúc chạy, không cần gọi lệnh status lặp lại. Hướng dẫn, ví dụ chọn model và vị trí log nằm ở [docs/AGY_RUNNER.md](docs/AGY_RUNNER.md); log local trong `.agy-runs/` được Git bỏ qua.

## Chức năng hiện tại

Nhận diện Qlaok dùng logo **Q + menu** thống nhất trên web/PWA và mobile. Asset gốc, bản in và hướng dẫn xuất icon: [brand guide](docs/brand/README.md).

Trong Super Admin, danh sách giao dịch gói hỗ trợ lọc trạng thái và tìm theo mã giao dịch, chủ quán hoặc mã tham chiếu ngân hàng. Khi duyệt, người quản trị phải nhập số tiền đã đối chiếu và có thể nhập mã tham chiếu ngân hàng.

Tab Hệ thống của Super Admin hiển thị nhật ký kiểm toán chỉ đọc, cho phép lọc hành động và tìm trong đối tượng, người thực hiện và chi tiết đã che thông tin nhạy cảm.

Khi POS nhận lỗi thiếu quyền, giao diện nêu rõ lần gửi bị từ chối và giữ yêu cầu chờ: một lần gửi trước có thể đã tạo đơn dù phản hồi bị mất. Người dùng cần kiểm tra đơn trước khi bỏ yêu cầu chờ hoặc thử lại với cùng khóa chống trùng.

Lối tắt báo cáo và cấu hình Option/Topping trong POS chỉ hiển thị khi nhân viên có quyền tương ứng; quyền truy cập và thay đổi vẫn được kiểm tra ở máy chủ.

Homepage được rà lại nội dung VI/EN ngày 20/10/2026, tập trung vào nhu cầu chủ quán và thông tin gói thực tế. Xem [review nội dung homepage](docs/HOMEPAGE_COPY_REVIEW.md).

- QR Cửa `/s/[slug]`: thông tin quán, Wi-Fi, giờ mở cửa, bài viết/khuyến mãi. QR Bàn `/s/[slug]/menu`: catalog, tùy chọn, giỏ hàng, gửi đơn, theo dõi bằng token riêng và 2 nút hỗ trợ nhanh tại bàn đã xác thực QR (**Gọi phục vụ** / **Xin hóa đơn**). Khi chủ quán hoặc Super Admin đổi đường dẫn (`slug`), các đường dẫn cũ được bảo lưu bền vững trong `public.shop_slug_aliases` (ngăn đụng độ chéo quán), tự phân giải về đúng quán kèm xác thực chữ ký QR bàn và chuyển hướng (`router.replace`) sang URL chuẩn hiện tại với đầy đủ tham số truy vấn (`src`, `tableId`, `sig`, `table`, `lang`). Layout máy chủ của `/s/[slug]` (`force-dynamic`) xác minh tồn tại và quyền hiển thị trước khi trả phản hồi: slug không tồn tại hoặc quán chưa công khai (`is_published = false`) đối với khách công khai/người dùng không có quyền đều trả **HTTP 404** thật giống hệt nhau (không lộ sự tồn tại quán nháp và không tạo streaming soft-404), trong khi chủ quán, thành viên đang hoạt động hoặc Super Admin vẫn xem trước được; khi cơ sở dữ liệu gặp sự cố, trang trả lỗi khả dụng tạm thời (**HTTP 500** kèm nút thử lại, còn `GET /api/shops?slug=...` trả **HTTP 503** `STOREFRONT_UNAVAILABLE`) thay vì báo sai 404.
- Dashboard: tổng quan (kèm checklist thiết lập quán lần đầu 6/6 bước: thông tin quán/Wi-Fi, giờ mở cửa có tích xác nhận tường minh `opening_hours_confirmed` tại `/dashboard/settings#opening-hours-settings`, VietQR thanh toán, thực đơn, bàn & QR, công khai cửa hàng), đơn hàng/POS, màn hình bếp (KDS `/dashboard/kitchen`), catalog/tồn kho, báo cáo, bài viết, OCR, QR Studio, settings và billing. Quản lý thực đơn `/dashboard/catalog` thiết kế theo dạng danh sách hàng ngang gọn gàng (compact horizontal row) trên desktop, thao tác nhanh bật/tắt còn món, sửa giá bán và tồn kho trực tiếp (`inputMode="numeric"`, Enter/blur save, kiểm tra chặt chẽ giá trị nhập không tự biến đổi sai lệch, lưu lạc quan kèm rollback khi lỗi), tự co giãn không bị cắt xén điều khiển trên màn hình hẹp; phân trang thực đơn với các kích thước trang chuẩn chính xác `10, 20, 50, 100` món/trang, giữ bộ lọc và tự động đặt lại trang 1 khi đổi danh mục/tìm kiếm hoặc co trang khi đổi dữ liệu. Hỗ trợ xuất và nhập file Excel `.xlsx` để sửa giá bán và tồn kho hàng loạt: file xuất chứa ID món ổn định, danh mục, tên món, giá bán và tồn kho (tồn kho không giới hạn biểu diễn bằng `∞` và khôi phục thành `null`); nhập file đối chiếu theo ID món ổn định, chỉ cập nhật giá và tồn kho, không tạo mới hay xóa món, kiểm tra tính hợp lệ và hiển thị preview phân loại dòng thay đổi/không đổi/lỗi trước khi áp dụng, báo cáo chi tiết dòng thành công/thất bại và ngăn áp dụng lại bản xem trước cũ; đồng bộ ngữ nghĩa trạng thái hết hàng dẫn xuất (derived sold-out state: tồn kho về 0 tự động chuyển `is_available = false`, tăng tồn kho dương tự động chuyển `is_available = true`, không giới hạn giữ nguyên trạng thái); bảo vệ tuyệt đối các trường ID quán, tên, danh mục, options và quyền. Onboarding (`/onboarding`) giữ lại quán nháp đã lưu khi bước nhập thực đơn đầu tiên gặp lỗi và dùng ID ổn định (`onboarding:<shopId>:first-category`, `onboarding:<shopId>:first-item`) để thử nhập lại danh mục/món đầu tiên an toàn mà không tạo trùng quán hay món.
- Báo cáo dùng `GET /api/orders?shopId=…&view=reports` có kiểm tra cả `orders.view` và `reports.view`; RPC server-only `report_orders_snapshot` đọc lịch sử trong một snapshot PostgreSQL, trả HTTP 422 với mã `REPORT_ORDER_SNAPSHOT_CAP_EXCEEDED` nếu vượt 100.000 đơn, và báo lỗi nếu không đọc được thay vì trả thiếu. Migration tương ứng phải được áp dụng trước khi triển khai code. Hoàn tiền theo ngày dùng thời điểm hoàn thực tế, còn doanh thu đơn theo ngày tạo và trạng thái hiện tại; đây chưa phải sổ giao dịch độc lập.
- mPOS & KDS: tạo/sửa đơn, màn hình bếp KDS (`/dashboard/kitchen` lọc đơn đang hoạt động `new/preparing` ưu tiên đơn cũ nhất trước, cảnh báo quá 15 phút và thao tác chạm `new → preparing → completed` chỉ bật cho thành viên có `orders.fulfill`), phục vụ, thu/hoàn tiền thủ công hoặc đối soát tự động VietQR cho đơn hàng khách qua SePay (`/api/webhooks/sepay/[shopId]`, tách biệt hoàn toàn với nâng cấp gói SaaS `/api/webhooks/payment`), giảm giá, hóa đơn theo bàn/session, ghi nhận yêu cầu in, nhận chuông/thông báo và tiếp nhận/hoàn tất yêu cầu phục vụ từ QR bàn (`pending → acknowledged → resolved`). Server định giá từ catalog; fulfillment `new/preparing/completed/cancelled` và yêu cầu xin hóa đơn độc lập hoàn toàn với payment `unpaid/paid/refunded`. Xem [hướng dẫn đối soát SePay](docs/SEPAY_WEBHOOK_SETUP.md).
- Quy trình đơn hàng & in tem pha chế: tùy biến quy trình phục vụ theo mẫu (`classic_kitchen`, `counter_bar_serve`, `simple_counter`, `custom`) tại `/dashboard/settings#order-workflow-settings`, đồng bộ bước hiển thị trên Thu ngân/POS, KDS và timeline khách (`ShowToStaffModal`); cấu hình in tem dán ly và phiếu pha chế (`cup_sticker_50x30`, `cup_sticker_40x30`, `production_slip_58mm`, `production_slip_80mm`) theo chế độ tách (`per_item_unit`, `per_line_item`, `single_ticket`) tại `/dashboard/settings#label-print-settings`, hỗ trợ nút in tem trực tiếp trên thẻ đơn, xem trước, đếm bản in lại độc lập và bảo vệ QR thanh toán chỉ in khi chưa trả tiền. Xem [hướng dẫn quy trình đơn và in tem](docs/ORDER_WORKFLOW_AND_LABEL_PRINTING.md).
- Quản lý bàn trên web tại `/dashboard/qr-studio`: tạo/sửa tên, mã bàn, khu vực, sức chứa, bật/tắt và lưu trữ; hỗ trợ sơ đồ mặt bằng (floor plan) với chế độ xem danh sách (list) và sơ đồ trực quan (map), bộ lọc trạng thái/khu vực, làm mới, chủ quán/quản trị kéo-thả hoặc dùng phím mũi tên di chuyển vị trí bàn (bước nhảy 2% mỗi lần bấm) với cập nhật lạc quan (rollback khi lỗi), canvas bảo toàn giới hạn mặc định `CANVAS_BOUNDS` (x 7/93, y 9/91) khi bề mặt đạt tối thiểu 1200x680px và tự co vào an toàn theo lề 80px ngang, 64px dọc trên các kích thước khác để không khuất thẻ bàn; mỗi bàn có QR riêng tự chọn bàn khi mở menu. Báo cáo có tab **Theo bàn**; đơn cũ giữ tên bàn lịch sử và được phân biệt với bàn quản lý/Mang về. Xem [hướng dẫn bàn](docs/TABLE_MANAGEMENT.md).
- Membership theo shop: `owner`, `cashier`, `staff`, kiểm quyền ở API. Super Admin tại `/admin` dùng kiểm tra quyền server. Đăng nhập Chủ quán và Super Admin dùng giao diện Qlaok. Máy chủ Qlaok kiểm tra thông tin đăng nhập qua Zitadel Session API rồi hoàn tất luồng Authorization Code + PKCE cho web và mobile; khóa gọi dịch vụ chỉ nằm trên máy chủ. Đăng nhập Nhân viên tại quán (`mode === 'staff'`) vẫn tách biệt qua `shop_member_credentials`. Xem [tài liệu Zitadel & PostgreSQL tự host](docs/SELF_HOSTED_POSTGRES_ZITADEL.md).
- Storefront hỗ trợ **8 ngôn ngữ**: `vi/en/ko/ja/zh/es/it/ru`, giới hạn theo gói và cấu hình quán; bộ chuyển ngôn ngữ trên storefront tôn trọng đúng danh sách `supported_langs` đã cấu hình của quán (chuẩn hóa qua `normalizeShopSupportedLangs`, giới hạn theo gói của chủ quán). Giao diện quản trị, marketing, auth và mobile hỗ trợ **VI/EN**, mặc định VI; đây là hai miền ngôn ngữ riêng. Analytics ghi nhận sự kiện cho cả 8 ngôn ngữ storefront và từ chối mã ngôn ngữ không hỗ trợ. Nút sao chép mật khẩu Wi-Fi báo lỗi nếu trình duyệt từ chối, và chỉ ghi sự kiện khi sao chép thành công. Nút sao chép mã khuyến mãi cũng báo lỗi và thử cách dự phòng khi Clipboard API bị từ chối.
- AI dịch/OCR qua gateway OpenAI-compatible cấu hình `AI_*`, kết hợp Tesseract; upload ảnh dùng Garage object storage (S3-compatible, bucket công khai `qlaok-media`) cấu hình qua các biến server-only `S3_*` với path-style addressing (`forcePathStyle: true`); Cloudflare R2 chỉ là đường dự phòng nếu được cấu hình. Giới hạn tải ảnh 5 MB với MIME hợp lệ; dữ liệu ảnh không lưu dưới dạng Base64 trong DB. Khi cả hai kho lưu trữ vắng mặt hoặc lỗi, hệ thống fail closed an toàn (503/502). `/api/ai/translate` yêu cầu phiên còn hiệu lực, `shopId` và `purpose` thuộc `catalog`/`promotion` (mặc định `catalog`); nhân viên/thu ngân được xác minh lại membership, credential và `session_version` trên mỗi request, đồng thời phải có `catalog.manage` cho nội dung danh mục hoặc `promotions.manage` cho nội dung khuyến mãi tại đúng shop. `/api/ai/ocr-menu` yêu cầu `catalog.manage` và đối chiếu gói theo đúng chủ sở hữu của quán đang chọn đã được xác thực quyền. Nội dung AI/OCR cần được merchant kiểm tra trước khi lưu.
- Mobile Expo hỗ trợ hai chế độ đăng nhập tách biệt trên `AuthScreen`: **Chủ quán** (đăng nhập/đăng ký/khôi phục mật khẩu qua luồng đăng nhập Authorization Code + PKCE `S256` hiển thị giao diện Qlaok trong luồng xác thực di động và nhận deep link `qlaok://auth/callback`, đổi mã qua `POST /api/auth` `action: 'oidc_mobile_exchange'`, lưu phiên chủ quán cô lập tại `qlaok_mobile_owner_session_v1` trong SecureStore kèm Qlaok `accessToken` và JWT PostgREST ngắn hạn `role: 'authenticated'` khi server cấu hình `PGRST_JWT_SECRET`, không truy cập `*.supabase.co`, và 5 tab tổng quan, catalog, đơn, khuyến mãi, settings) và **Nhân viên tại quán** (`shopIdentifier` + `username` + `password` qua `loginStaff` → `POST /api/auth` `action: 'staff_login'`, lưu phiên HMAC nhân viên cô lập trong SecureStore/storage riêng `qlaok_mobile_staff_session_v1` và điều hướng vào `StaffWorkspace` + `AssistedOrderScreen` cố định theo `session.activeShopId`). Khi thiếu `EXPO_PUBLIC_ZITADEL_CLIENT_ID`, màn hình đăng nhập chủ quán fail closed kèm thông báo cấu hình rõ ràng và không fallback về Supabase. Nhân viên có membership đang hoạt động và quyền `orders.create` (không bắt buộc `orders.view`) có thể chọn bàn đang hoạt động hoặc Mang về, chọn món/tùy chọn (`options_json` từ `GET /api/catalog` và bàn từ `GET /api/tables` qua `staffApi` chỉ gửi Bearer token nhân viên, không truy vấn trực tiếp Supabase hay đọc/poll danh sách đơn `/api/orders`), gửi đơn `source: 'counter_pos'` kèm `idempotency_key` lên `POST /api/orders` (nhận HTTP 201, giữ nguyên giỏ và khóa chống trùng để thử lại khi lỗi mạng). Đơn do nhân viên ghi hộ khách tại bàn luôn giữ trạng thái **chưa thanh toán (`unpaid`)**, không lộ thao tác thu tiền/giảm giá/hoàn tất phục vụ; khi nhân viên đăng xuất trên thiết bị dùng chung sẽ xóa phiên nhân viên và dọn phiên chủ quán còn tồn đọng qua helper hủy push token trước khi về màn hình đăng nhập (còn khi token nhân viên hết hạn 401/`STAFF_SESSION_REVOKED` chỉ thoát phiên nhân viên kèm thông báo hết hạn mà không đăng xuất chủ quán). Thao tác hoàn tiền/hủy đơn của chủ quán/thu ngân trên mobile yêu cầu nhập lý do theo ngôn ngữ VI/EN đang chọn; server kiểm tra hợp lệ (bắt buộc, tối đa 500 ký tự) và ghi nhận `refund_reason`/`cancelled_reason` vào đơn cùng audit log. Khi có cấu hình `EXPO_PUBLIC_EAS_PROJECT_ID` (hoặc `extra.eas.projectId`) và chứng chỉ APNs/FCM trên EAS, workspace chủ quán đăng ký Expo push token theo shop đang xem (cần quyền `orders.view`, tự thử lại khi lỗi mạng tạm thời), nhận thông báo đơn QR mới có âm báo và chạm mở đúng tab Đơn của quán đó (nếu quán không khả dụng hoặc không còn quyền `orders.view` sẽ báo lỗi rõ ràng, không tự chuyển sang quán khác); khi đăng xuất chủ động hoặc tự thoát phiên do HTTP 401 đều thử hủy token best-effort qua API xác thực trước khi xóa phiên local (nếu access token đã hết hạn/không hợp lệ khiến `DELETE /api/push-tokens` trả 401 thì không lặp đệ quy và vẫn xóa phiên local). In mobile hiện là preview/mô phỏng; chưa kiểm chứng trên thiết bị vật lý iOS/Android thật.

### Cài đặt quán và thao tác hàng loạt thực đơn

- `/dashboard/settings` được chia thành năm tab: **Thông tin quán**, **Giao diện**, **Thanh toán**, **Đơn hàng & in ấn**, và **Nhân viên**. Deep link checklist và cấu hình hiện có (`#opening-hours-settings`, `#payment-qr-settings`, `#order-workflow-settings`, `#label-print-settings`) tự mở đúng tab chứa mục đích.
- `/dashboard/catalog` hỗ trợ chọn từng món hoặc chọn tất cả món đang thấy trên trang; lựa chọn được giữ khi chuyển trang và xóa khi đổi quán, từ khóa hoặc danh mục. Thanh thao tác chỉ hiện khi có lựa chọn: đặt cùng một giá VND, bật/tắt còn hàng, chuyển danh mục hoặc xóa sau xác nhận. Bật/tắt chỉ đổi `is_available`, không đổi số lượng tồn kho. Giá, chuyển danh mục và xóa cần `catalog.manage`; trạng thái còn hàng cần `catalog.manage` hoặc `inventory.adjust`. API xác minh lại membership, quán và ID món trước khi ghi.
- Chi tiết giới hạn, quyền và endpoint: [thao tác hàng loạt catalog](docs/CATALOG_BULK_ACTIONS.md).

| Gói | Giá cấu hình/tháng | Món tối đa | Ngôn ngữ tối đa | OCR | Theme |
| --- | ---: | ---: | ---: | --- | --- |
| Free | 0đ | 5 | 1 | Không | Không |
| Basic | 39.000đ | 25 | 3 | Không | Có |
| Premium | 69.000đ | 999999 (hiển thị không giới hạn) | 8 | Có | Có |

Dashboard khóa AI OCR ở Free/Basic, giới hạn theme từ Basic và số ngôn ngữ theo gói; API kiểm tra lại quyền trước khi lưu, còn thao tác bị chặn dẫn tới lựa chọn nâng cấp gói phù hợp.

Nguồn cấu hình: `src/lib/plan-limits.ts`; copy dùng chung ở `src/lib/plan-copy.ts`, giá thanh toán server ở `src/lib/db.ts`.

## Chạy local

Dùng **Node.js 24** để khớp job verify CI và các test TypeScript strip-types; npm và lockfile đã có trong từng app.

```bash
npm ci
cp .env.example .env.local
# Điền biến môi trường của môi trường phát triển riêng
npm run dev
```

Web tại `http://localhost:3000`. Đây không phải app offline hoàn chỉnh: dữ liệu chính cần Supabase đã có schema. Khi bảng shop trống, một số đường đọc (gồm `/api/health`) có thể kích hoạt seed; health không phải probe thuần read-only. HTTP 200 hoặc `status: ok` chưa đủ: xem `environment.supabaseTablesReady` và `supabaseMessage`.

```bash
npm ci --prefix mobile
cp mobile/.env.example mobile/.env
npm start --prefix mobile
```

Điện thoại thật cần API URL qua IP LAN hoặc backend phát triển truy cập được. Xem [mobile/README.md](mobile/README.md).

## Biến môi trường

Sao chép mẫu, không commit giá trị thật.

| Nhóm | Biến | Vai trò |
| --- | --- | --- |
| Zitadel OIDC (web/mobile/server) | `ZITADEL_ISSUER_URL`, `ZITADEL_CLIENT_ID`, `ZITADEL_REDIRECT_URI`, `ZITADEL_MOBILE_CLIENT_ID`, `ZITADEL_MOBILE_REDIRECT_URI` | Cấu hình OIDC public PKCE client (`https://auth.vunph.click`, không dùng client secret). Web redirect URI: `https://qlaok.vunph.click/api/auth/callback`; Mobile native redirect URI: `qlaok://auth/callback` |
| Email đăng nhập/xác thực | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, tùy chọn `SMTP_FROM_NAME`, `SMTP_SECURE` | Gửi mã xác thực đăng ký và email đặt lại mật khẩu từ server; nếu thiếu cấu hình, các thao tác gửi email báo lỗi thay vì báo thành công. Chỉ lưu server-side, không đưa vào `NEXT_PUBLIC_*` / `EXPO_PUBLIC_*` |
| PostgREST tự host (tương thích Supabase SDK) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `PGRST_JWT_SECRET` | Trỏ tới Qlaok trên VPS, không phải Supabase Cloud. Production bắt buộc HTTPS; HTTP loopback chỉ được phép khi phát triển/kiểm thử. Khóa public có role `anon`; `PGRST_JWT_SECRET` (chỉ server, ≥ 32 ký tự) ký JWT ngắn hạn `role: 'authenticated'` (`sub = <owner_uuid>`) |
| PostgreSQL LISTEN/NOTIFY | `QLAOK_DATABASE_URL`, `QLAOK_DB_NAME` | Kết nối database trực tiếp chỉ từ server để nhận trigger notifications và kiểm tra realtime; không expose cho browser/mobile |
| Backend PostgREST | `SUPABASE_SERVICE_ROLE_KEY` | Khóa bí mật server-side: JWT legacy có `role: service_role` hoặc khóa Supabase mới `sb_secret_...`; từ chối publishable/anon và chuỗi không đúng định dạng |
| Phiên | `SESSION_SECRET` | Secret ký phiên máy chủ; đăng nhập và khôi phục mật khẩu Chủ quán/Super Admin dùng Zitadel OIDC |
| Billing webhook | `PAYMENT_WEBHOOK_SECRET` | Xác thực callback thanh toán gói SaaS (`/api/webhooks/payment`). Hỗ trợ payload phẳng với header `x-webhook-secret`/`Authorization: Apikey …` hoặc HMAC raw-body `x-webhook-signature`, và envelope PayOS có `data` + `signature` HMAC-SHA256 bằng checksum key của kênh. **Bắt buộc**: không có giá trị mặc định; nếu thiếu, mọi webhook bị từ chối (503). Callback thanh toán thật bắt buộc `accountNumber` không rỗng và khớp một trong các số tài khoản nhận đã cấu hình trước khi hoàn tất thanh toán (thiếu cấu hình trả 503, thiếu hoặc lệch tài khoản bị từ chối với 400); dev simulator được miễn trừ |
| Tài khoản nhận SaaS (server allowlist) | `SAAS_BANK_ACCOUNTS` | Tùy chọn allowlist nhiều tài khoản nhận tiền SaaS phía server cho `/api/webhooks/payment`, định dạng JSON array chứa các chuỗi số tài khoản (VD: `["123456789","987654321"]`). Khi được cấu hình (chuỗi không rỗng), biến này có thẩm quyền cao nhất (authoritative) để xác thực callback: mọi tài khoản công khai hiển thị trong `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` bắt buộc phải nằm trong allowlist của server, nếu không callback cho tài khoản đó sẽ bị từ chối (400 RECEIVING_ACCOUNT_MISMATCH). Server chỉ parse mảng JSON của các chuỗi không rỗng, tự chuẩn hóa loại bỏ khoảng trắng và loại trùng giữ thứ tự xuất hiện đầu tiên. Nếu cấu hình sai định dạng (JSON lỗi, không phải mảng, mảng rỗng, hoặc phần tử không phải chuỗi/rỗng), hệ thống fail-closed về danh sách rỗng và từ chối 503 mọi callback (không fallback) |
| Tài khoản nhận SaaS (server legacy) | `SAAS_BANK_ACCOUNT` | Tùy chọn legacy ghi đè đơn lẻ phía server cho tài khoản nhận tiền thanh toán gói SaaS (`/api/webhooks/payment`). Khi được đặt tường minh, biến này có thẩm quyền cao nhất (authoritative) để xác thực callback; mọi tài khoản công khai hiển thị trong `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` phải trùng khớp với tài khoản này, nếu không callback sẽ bị từ chối (400 RECEIVING_ACCOUNT_MISMATCH). Khi `SAAS_BANK_ACCOUNTS` vắng mặt hoặc để trống, server dùng giá trị này làm tài khoản hợp lệ; nếu cả hai biến server đều vắng mặt hoặc để trống, webhook validation ưu tiên fallback về danh sách tài khoản hợp lệ từ `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` trước khi xét `NEXT_PUBLIC_SAAS_BANK_ACCOUNT` |
| SePay đơn hàng quán | `SEPAY_SECRET_ENCRYPTION_KEY` | Khóa chủ AES-256-GCM (tối thiểu 32 ký tự) để mã hóa tại chỗ khóa HMAC SePay của từng cửa hàng trong `public.shop_sepay_configs` cho `/api/webhooks/sepay/[shopId]`. **Bắt buộc** cho tính năng đối soát tự động đơn khách: không có mặc định; thiếu hoặc `< 32` ký tự → lưu cấu hình và nhận webhook trả 503 |
| Billing dev | `PAYMENT_DEV_SIMULATE` | Tùy chọn, chỉ ngoài production: `true` cho phép chủ quán giả lập webhook (`simulateWebhook`) cho đơn của chính mình. Quyền truy cập callback của Super Admin đã xác thực không bỏ qua đối chiếu `accountNumber`; chỉ bộ giả lập dev được kích hoạt tường minh (`isDevSandboxSimulator`) mới được miễn trừ |
| Billing VietQR (public multi-account) | `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` | Danh sách tài khoản nhận tiền SaaS công khai cho UI `/dashboard/billing` dạng JSON array: `[{"bin":"970436","account":"123456789","accountName":"Qlaok Co","bankName":"VCB"}, ...]`. Bắt buộc `bin` và `account` (chuỗi không rỗng); tùy chọn `accountName` (mặc định rỗng) và `bankName` (mặc định theo `bin`); bỏ qua hoàn toàn trường `id`. Thứ tự trong JSON là thứ tự hiển thị. **Lưu ý bảo mật:** Đây là thông tin công khai hiển thị trên mã QR nhận tiền (public recipient details only), tuyệt đối không chứa secret hay private key. Khi có từ 2 tài khoản hợp lệ trở lên, UI hiển thị bộ chọn tài khoản ngân hàng nhận tiền nhỏ gọn, song ngữ VI/EN; khi có đúng 1 tài khoản, hiển thị UI như cũ (không hiện bộ chọn). Nếu cấu hình sai định dạng (JSON lỗi, không phải mảng, mảng rỗng, hoặc phần tử không hợp lệ), fail-closed về không có tài khoản (ẩn QR) và không fallback về biến legacy. Khi server `SAAS_BANK_ACCOUNTS` hoặc `SAAS_BANK_ACCOUNT` được cấu hình tường minh, phía server có thẩm quyền tuyệt đối (authoritative) để xác thực callback; mọi tài khoản công khai hiển thị trong `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` khi đó bắt buộc phải nằm trong allowlist của server, nếu không callback cho tài khoản đó sẽ bị từ chối (400 RECEIVING_ACCOUNT_MISMATCH). Khi cả hai biến server `SAAS_BANK_*` đều vắng mặt/để trống, server dùng các số tài khoản đã chuẩn hóa từ danh sách này làm allowlist đối soát cho webhook trước khi fallback về biến legacy |
| Billing VietQR (public legacy) | `NEXT_PUBLIC_SAAS_BANK_BIN`, `NEXT_PUBLIC_SAAS_BANK_ACCOUNT`, `NEXT_PUBLIC_SAAS_BANK_ACCOUNT_NAME`, `NEXT_PUBLIC_SAAS_BANK_NAME` | Cấu hình tài khoản đơn lẻ legacy hiển thị QR ở `/dashboard/billing`. Chỉ được dùng khi `NEXT_PUBLIC_SAAS_BANK_ACCOUNTS` vắng mặt hoặc để trống. Thiếu BIN/số TK → trang hiện "chưa cấu hình thanh toán, liên hệ hỗ trợ" thay vì QR giả; `NEXT_PUBLIC_SAAS_BANK_ACCOUNT` làm fallback đối soát cuối cùng cho webhook khi cả hai biến server và biến danh sách công khai chưa đặt |
| Migration | `npm run db:migrate` / `scripts/migrate-self-hosted.mjs` | Chạy các migration PostgreSQL tự host còn thiếu theo thứ tự, kiểm tra checksum và lưu lịch sử trong `public.schema_migrations`; không cần Supabase Management API/PAT |
| AI | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_VISION_MODEL` | Gateway text/vision |
| Demo login | `ENABLE_DEMO_LOGIN` | Chỉ cho phép `action: demo_login` khi biến này đúng chính xác `true` và `NODE_ENV` không phải `production`; production luôn từ chối |
| Garage (S3) | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET_NAME`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL` | Object storage chính, S3-compatible path-style (`forcePathStyle: true`), bucket `qlaok-media` |
| R2 dự phòng | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `NEXT_PUBLIC_R2_PUBLIC_URL` | Chỉ dùng làm fallback nếu Garage không được cấu hình hoặc upload Garage lỗi |
| Mobile | Theo `mobile/.env.example` (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_ZITADEL_ISSUER_URL`, `EXPO_PUBLIC_ZITADEL_CLIENT_ID`, `EXPO_PUBLIC_ZITADEL_REDIRECT_URI`, `EXPO_PUBLIC_POSTGREST_URL`, tùy chọn `EXPO_PUBLIC_EAS_PROJECT_ID`) | Chỉ URL API/PostgREST tự host, Zitadel PKCE Client ID công khai (`qlaok://auth/callback`) và EAS project ID; production/release bắt buộc HTTPS; HTTP loopback/LAN chỉ cho development; không chứa backend secret và không truy cập `*.supabase.co`. Push thiết bị thật cần EAS project ID + APNs/FCM credentials |

Dùng secret phiên ngẫu nhiên tối thiểu 32 ký tự theo mẫu. Không dựa vào giá trị mặc định trong code cho deployment thật. Không chép service-role vào biến `NEXT_PUBLIC_*`/`EXPO_PUBLIC_*`.

## Database và realtime

Áp dụng **toàn bộ** migration theo thứ tự tên file vào môi trường đã chọn:

```text
001_init_qlaok.sql
002_mpos_orders_inventory.sql
002z_reconcile_legacy_bank_refs.sql
003_security_rls_and_atomic_mpos.sql
004_memberships_billing_payments_audit.sql
005_order_commit.sql
006_orders_realtime_publication.sql
007_shop_tables.sql
008_mobile_push_tokens.sql
009_table_service_requests.sql
010_shop_order_stats_summary.sql
011_sepay_order_reconciliation.sql
012_table_floor_plan.sql
013_opening_hours_confirmed.sql
014_shop_slug_aliases.sql
015_atomic_payment_completion.sql
016_order_workflow_and_label_printing.sql
017_order_workflow_rpc.sql
018_shop_staff_accounts.sql
019_revoke_staff_trigger_execute.sql
020_remove_legacy_base64_images.sql
021_zitadel_identity_mapping.sql
022_postgres_realtime_notifications.sql
023_restore_record_staff_login_failure_atomic.sql
20261028000100_analytics_atomic_view_count.sql
20261028000200_floor_plan_active_orders_index.sql
20261028000300_orders_order_code_unique.sql
20261028000400_orders_pos_idempotency_prefix_unique.sql
20261029000100_bulk_set_items_availability_atomic.sql
20261030000100_order_audit_logs_subjects.sql
20261030000200_reload_postgrest_schema_cache.sql
20261030000300_admin_owner_invitation_claims.sql
20261101000100_analytics_event_view_count_atomic.sql
20261102000100_revoke_trigger_function_execute.sql
20261102000200_admin_delete_owner_shop_atomic.sql
20261103000100_harden_postgrest_direct_writes.sql
20261103000200_owner_session_revocation.sql
20261103000300_orders_assisted_idempotency_prefix_unique.sql
20261103000400_enforce_plan_expiry_and_renewal.sql
20261103000500_admin_transfer_shop_ownership_atomic.sql
20261126000100_settle_table_bill_optimistic_lock.sql
20270101000100_settle_table_bill_idempotency_lock.sql
```

Danh sách trên đối chiếu đủ 42 file migration hiện có trong `supabase/migrations/`; chạy `npm run db:migrate` để áp dụng các migration còn thiếu theo thứ tự.

`npm run db:migrate` gọi `scripts/migrate-self-hosted.mjs`, chạy từng migration PostgreSQL tự host còn thiếu theo thứ tự tên file trong một transaction riêng, kiểm checksum, lưu lịch sử trong `public.schema_migrations` và phát `NOTIFY pgrst, 'reload schema'` một lần sau khi lô migration mới hoàn tất thành công (tránh phát trùng nếu migration cuối đã có sẵn lệnh này); script không gọi Supabase Management API. Chỉ chạy khi đã xác định đúng DB đích. Migration `20261102000200_admin_delete_owner_shop_atomic.sql` cung cấp RPC xóa owner/shop theo transaction, khóa hàng gốc trước khi kiểm tra lịch sử để tránh race với insert dùng khóa ngoại, và chỉ cấp quyền gọi trực tiếp cho `service_role`; API Super Admin gọi hai RPC này. `002z` lưu archive nhóm bank reference trùng trước khi tạo unique index; cần đối chiếu thủ công trường hợp lịch sử, không coi row giữ lại là kết luận đối soát. Migration `20261028000300` từ chối tạo unique index nếu mã đơn cũ bị trùng để không tự đổi mã lịch sử; cần đối soát các đơn đó rồi chạy migration lại.

Migration `20261030000100_order_audit_logs_subjects.sql` mở rộng audit đơn hàng để phân biệt đơn với yêu cầu phục vụ bàn và thêm `admin_audit_logs` append-only. Order audit chỉ đọc theo quyền `reports.view` của shop qua `/api/orders/audit`; nhật ký Super Admin chỉ đọc qua `/api/admin/audit` sau khi xác thực Super Admin. JSONL cục bộ chỉ là bản dự phòng khi ghi DB lỗi, với thư mục/file riêng tư và xoay vòng giới hạn (hoặc khi DB chưa cấu hình); ghi DB thành công thì không ghi thêm JSONL. Replay idempotent không đổi trạng thái đã lưu (PATCH yêu cầu phục vụ, thu tiền đơn đã paid, `update_order_status` của Super Admin) không tạo thêm dòng audit đơn hay `admin_audit_logs`.

`GET /api/admin` chỉ cho Super Admin xem trạng thái cấu hình AI Gateway, Garage S3 và Cloudflare R2. Các cờ `aiConfigured`, `garageConfigured` và `r2Configured` kiểm tra đủ trường cấu hình bắt buộc; chúng không kiểm tra kết nối đến dịch vụ. API chỉ trả origin HTTP(S) đã làm sạch của AI Gateway, không trả thông tin xác thực, đường dẫn hay query token.

Migration `020` xóa URI ảnh Base64 cũ khỏi `items.image_url`, `shops.logo_url` và phần tử Base64 trong `shops.cover_urls`; URL ảnh bên ngoài cùng các bản ghi và trường khác được giữ nguyên. Nội dung ảnh Base64 bị xóa, không được chuyển sang Storage.

Khi có cấu hình DB, orders đọc DB làm nguồn chính; lỗi DB không được coi là ghi thành công hoặc ghép đơn local vào dữ liệu thật. `.local-db` còn phục vụ một số phần legacy/dev; không phải cơ chế offline đồng bộ đầy đủ. Local tables store chỉ tự tạo bảng seed khi khởi tạo ngoài production; ở `NODE_ENV=production`, thiếu `.local-db/shop-tables.json` sẽ báo `LOCAL_TABLES_STORE_MISSING` thay vì trả dữ liệu demo.

`POST /api/orders` giới hạn JSON body ở 1 MiB; `POST /api/service-requests` giới hạn 16 KiB. Server kiểm tra byte thực tế khi đọc stream và trả HTTP 413 nếu vượt mức, kể cả khi `Content-Length` thiếu hoặc khai nhỏ hơn body.

**Web và mobile:** PostgreSQL triggers `LISTEN/NOTIFY` → broker server → `/api/orders/events` SSE có xác thực → client tải lại dữ liệu qua API. Staff cần quyền shop; guest cần header `x-tracking-token`. Không mở public orders/RLS để client đăng ký trực tiếp. Mobile dùng polling 30 giây khi SSE lỗi và dừng subscription/polling theo trạng thái màn hình/app. Xem [REALTIME_NOTES.md](REALTIME_NOTES.md).

## Bảng dữ liệu và export

Bảng web thống nhất qua `react-data-table-component`; export báo cáo dùng CSV và XLSX thật theo tab/bộ lọc đang xem. Xem [phạm vi, chart và quy ước export](docs/DATA_TABLES_AND_EXPORT.md). Trang quản lý thực đơn `/dashboard/catalog` hỗ trợ xuất và nhập file Excel `.xlsx` chuyên dụng bằng ExcelJS cho phép sửa giá và tồn kho hàng loạt với mã món ổn định, hỗ trợ biểu diễn và khôi phục tồn kho không giới hạn (`∞` ↔ `null`), và bảng xem trước (preview) phân loại dòng thay đổi/không đổi/lỗi trước khi lưu lên server.

## Kiểm tra

```bash
npm run lint
npm run typecheck
npm run typecheck --prefix mobile
npm run test:unit
npm run test:review
npm run test:sql
npm test --prefix mobile
npm run build
```

`test:sql` dùng PGlite cô lập, gồm migration bàn và ranh giới RLS; review tests gồm auth, quyền/RLS, giá, đơn, admin, realtime và i18n. Không đóng đinh tổng số test: lấy kết quả của lần chạy thực tế.

`npm test` root còn chạy `test:e2e`, có ghi dữ liệu qua server. E2E chỉ chấp nhận HTTP loopback (`localhost`, `127.0.0.1`, `::1`); các nhóm ghi dữ liệu chỉ chạy khi đồng thời đặt `E2E_ALLOW_MUTATIONS=1` và `E2E_DISPOSABLE_DATABASE=1`. Không trỏ E2E vào production. Để chạy toàn bộ E2E trên fixture dùng một lần, dùng `bash scripts/run-e2e-ci.sh`; script cần Docker, tự dựng PostgreSQL 14 + PostgREST + Next.js, chạy migration trên DB mới, kiểm tra truy vấn tới `public.shops` qua PostgREST trước khi chạy E2E và xóa các container khi kết thúc. Nếu PostgREST hoặc health không sẵn sàng, runner in mã lỗi DB trong fixture để chẩn đoán. GitHub Actions chạy script này trước build/deploy. Các fixture `tests/*-ui-fixture.mjs` chỉ phục vụ kiểm tra UI local. Script `lint` chạy qua ESLint CLI chuẩn (`eslint .`) dùng flat config `eslint.config.mjs` với `next/core-web-vitals` và `next/typescript` qua `@eslint/eslintrc` `FlatCompat` trên cặp phiên bản tương thích Next.js 15 (`eslint@^9.39.5`, `eslint-config-next@^15.1.6`, `@eslint/eslintrc@^3.3.7`), bảo đảm non-interactive, tất định và pass (0 errors; lần chạy local ngày 2026-11-01 ghi nhận 37 warnings). GitHub Actions không chạy `npm run lint` như step riêng; `next build` vẫn chạy lint/type checks. Lưu ý: ESLint 9 hiện đã chạm mốc upstream EOL (hết hỗ trợ chính thức từ upstream ESLint); cấu hình này là giải pháp tương thích hoạt động ổn định trên runtime Next.js 15 hiện tại và cần được rà soát/nâng cấp đồng bộ khi dự án thực hiện nâng cấp framework Next.js trong tương lai, không khẳng định toolchain lint đang ở phiên bản upstream còn được hỗ trợ.

## Cấu trúc và đường dẫn

```text
src/app/                 marketing, auth, admin, dashboard, storefront, API
src/components/          dashboard/POS, storefront, shared UI/i18n
src/lib/                 auth, permissions, DB, mPOS, pricing, realtime, AI/R2/Garage
src/types/qlaok.ts        contracts và locale/order/payment/membership types
mobile/                  Expo React 18 / React Native 0.76; tách web React 19
supabase/migrations/     schema, RLS, RPC và publication
scripts/                 migration, backend env và realtime deployment check
tests/                   unit, regression, SQL và local UI fixtures
```

Demo seed: `/s/pho-hoi-an`, `/s/linh-spa-nail`, `/s/dac-san-mien-trung`; thêm `/menu` cho menu. Các route làm việc: `/dashboard`, `/dashboard/orders`, `/dashboard/kitchen`, `/dashboard/catalog`, `/dashboard/reports`, `/dashboard/posts`, `/dashboard/settings`, `/dashboard/ai-scanner`, `/dashboard/qr-studio`, `/dashboard/billing`, `/admin`.

## Triển khai và giới hạn

Push `main` kích hoạt `.github/workflows/deploy.yml`: verify web/mobile + SQL + build → phát hiện thay đổi trong `supabase/migrations/` → chỉ áp dụng migration khi có SQL migration thay đổi → SSH deploy đúng SHA → kiểm tra subscription orders. Chạy thủ công qua `workflow_dispatch` vẫn áp dụng migration. Workflow dùng PM2 và runtime env; đọc workflow trước khi sửa cổng hay deploy. Không push chỉ để cập nhật tài liệu nếu chưa có yêu cầu triển khai.

Máy in thật, thiết bị iOS/Android, giao dịch ngân hàng và trạng thái production cần kiểm chứng riêng. Web print ghi nhận yêu cầu in, không xác nhận đã ra giấy. Webhook nâng gói SaaS khác đối soát tiền khách trả cho merchant. Tổng hợp doanh thu/số lượng đơn của `GET /api/orders`, `dbGetShopAnalyticsSummary` và tab Tổng quan Mobile được tính phía server qua RPC `get_shop_order_stats_summary` (kèm fallback phân trang `.range()`) để không bị giới hạn 1000 dòng mặc định của PostgREST, trong khi danh sách `orders` chung trả về được giới hạn 1000 đơn gần nhất (riêng màn hình bếp KDS dùng `GET /api/orders?shopId=...&view=kds` lọc `new/preparing` tại DB và phân trang `.range()` để không làm khuất đơn đang chờ cũ sau 1000 đơn đã hoàn tất/hủy); audit/payment ledger cho chốt ca chưa hoàn chỉnh.

## Tài liệu

- [ARCHITECTURE.md](ARCHITECTURE.md): bản đồ code và luồng nghiệp vụ hiện tại.
- [docs/ORDER_WORKFLOW_AND_LABEL_PRINTING.md](docs/ORDER_WORKFLOW_AND_LABEL_PRINTING.md): quy trình phục vụ đơn hàng (workflow steps), in tem dán ly và phiếu pha chế, kiểm soát QR thanh toán và migration 016, 017.
- [docs/SEPAY_WEBHOOK_SETUP.md](docs/SEPAY_WEBHOOK_SETUP.md): đối soát tự động VietQR cho đơn hàng khách qua SePay (`/api/webhooks/sepay/[shopId]`), mã hóa secret AES-256-GCM và migration 011.
- [docs/TABLE_MANAGEMENT.md](docs/TABLE_MANAGEMENT.md): quản lý bàn, QR từng bàn, sơ đồ mặt bằng (floor plan), báo cáo và migration 007, 012.
- [docs/CODEX_TABLES_REVIEW.md](docs/CODEX_TABLES_REVIEW.md): kết quả kiểm tra độc lập và giới hạn của bản bàn/theme/UI.
- [docs/APP_REVIEW.md](docs/APP_REVIEW.md): kết quả rà soát, chênh lệch tài liệu và điểm cần theo dõi.
- [docs/QA_TEST_ACCOUNTS.md](docs/QA_TEST_ACCOUNTS.md): shop và tài khoản QA dùng cho kiểm thử; mật khẩu chỉ lưu trong `.env.testing` local và bị Git bỏ qua.
- [I18N_NOTES.md](I18N_NOTES.md), [REALTIME_NOTES.md](REALTIME_NOTES.md): chi tiết chuyên đề.
- [REVIEW_NOTES.md](REVIEW_NOTES.md), `AGY_*`: lịch sử review/triển khai; kết quả test trong đó thuộc thời điểm ghi.
- [TODO.md](TODO.md), [document.md](document.md): roadmap/đặc tả gốc, không dùng để khẳng định tính năng hiện tại đã hoàn tất.
