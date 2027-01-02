# LớpQR

Sổ điểm danh bằng webcam cho giảng viên. Mỗi giảng viên tự tạo tên đăng nhập và mật khẩu, quản lý các lớp riêng và xuất kết quả CSV. Máy chủ ghi giờ nhận. Quy tắc đi muộn dùng giờ quét theo mốc của từng buổi. Mỗi sinh viên chỉ được ghi nhận một lần trong một buổi.

## Chạy ngay trên laptop Windows

1. Cài Node.js 24 LTS nếu máy chưa có Node. Giải nén toàn bộ gói ZIP.
2. Mở thư mục vừa giải nén trong VS Code. Chọn **Terminal → New Terminal**.
3. Chạy `npm start`, sau đó mở **http://localhost:3000** bằng Edge hoặc Chrome.
4. Chọn **Tạo tài khoản** rồi đặt tên đăng nhập và mật khẩu của bạn. Tài khoản đầu tiên đăng ký (hoặc các tên đăng nhập trong biến môi trường `ADMIN_USERNAMES`) sẽ có quyền **Quản trị hệ thống** (Sysadmin).

Gói tải về đã có bản dựng trong `built/`. Lệnh chạy trên chỉ dùng Node.js và thư viện có sẵn của Node. Giữ thư mục `data/` khi nâng cấp. Để sao lưu bản trên laptop, dừng máy chủ trước rồi sao chép thư mục này tới vị trí riêng tư. Địa chỉ localhost chỉ truy cập được trên máy đang chạy ứng dụng.

## Đưa lên mạng với tên miền phụ workers.dev

Chỉ người triển khai cần tài khoản Cloudflare. Giảng viên đăng ký trực tiếp trên LớpQR. Hướng dẫn bên dưới dùng bộ lệnh Wrangler có trong dự án và tệp cấu hình mẫu ở thư mục gốc.

1. Chạy `npm ci` và `npx wrangler login` trong Terminal để cấp quyền cho tài khoản Cloudflare của nhóm.
2. Chạy `npx wrangler d1 create lopqr`. Lưu UUID của cơ sở dữ liệu mà Cloudflare trả về.
3. Sao chép `wrangler.example.jsonc` thành `wrangler.jsonc`, điền UUID vào `database_id`. Có thể sửa trường `name` để chọn tên ứng dụng. Trong Cloudflare Workers, thiết lập tên miền phụ workers.dev nếu tài khoản chưa có.
4. Chạy `npx wrangler d1 migrations apply DB --remote` rồi `npx wrangler deploy`. Lệnh deploy in đường dẫn HTTPS thật của ứng dụng. Chia sẻ đường dẫn đó cho các giảng viên.
5. Thử đăng nhập bằng hai tài khoản. Tạo một lớp ở tài khoản thứ nhất rồi đăng nhập tài khoản thứ hai để kiểm tra danh sách riêng.

Cloudflare tạo kho dữ liệu mới cho lần triển khai này. Danh sách lớp từ một máy chủ khác có thể nhập lại bằng Excel/CSV. CSV kết quả buổi học là bản báo cáo. Ứng dụng không tự chuyển lịch sử điểm danh hay tài khoản giữa hai máy chủ.

## Sửa mã hoặc chia sẻ lên GitHub

- `components/attendance/` chứa giao diện, bảng điểm danh, nhập Excel và bộ quét webcam.
- `lib/accounts.ts` quản lý mật khẩu đã băm và phiên đăng nhập. `lib/attendance-server.ts` đối chiếu sinh viên với buổi học.
- `lib/camera-device.ts` xử lý API camera phòng học (xem `public/camera-api-v1.md`). Bộ quét webcam chống quét trùng cùng một mã trong 8 giây. Firmware ESP32 tạo một sự kiện cho mỗi lần đưa mã vào khung hình. Sau khi mã biến mất ít nhất 900 ms và hết thời gian chờ (mặc định 3 giây), sinh viên có thể quét lại. Bộ nhớ flash lưu tối đa 500 lượt chờ gửi. Cả một lượt và nhiều lượt đều gửi qua `POST /api/v1/device/scans` với mảng `scans`.
- `migrations/` chứa các lệnh tạo bảng. `portable/` chứa máy chủ Node/SQLite và điểm vào cho Cloudflare Worker.
- Sau khi sửa, chạy `npm ci`, `npm run build`, `npm test`, rồi `npm start`.
- Để công khai mã, tạo một repository GitHub **Public** và đưa nội dung thư mục dự án vào. Giữ các tệp giấy phép trong kho. Tệp dữ liệu `data/`, cấu hình riêng và bí mật đã có trong `.gitignore`.
- Để vận hành trên máy chủ Node riêng, dùng HTTPS với reverse proxy, đặt `PUBLIC_ORIGIN` bằng origin HTTPS thực, `HOST` theo mạng nội bộ của máy chủ và `PORT` theo cổng ứng dụng. `DATABASE_FILE` cho phép chọn ổ lưu SQLite lâu dài.

Ứng dụng dùng tên đăng nhập, không yêu cầu email. Phiên đăng nhập có thời hạn bảy ngày và bị hủy ở máy chủ khi đăng xuất. Bản này chưa có quy trình tự đặt lại mật khẩu qua email.

Mã của LớpQR dùng giấy phép MIT. Điều khoản cho thư viện và phông chữ kèm theo nằm trong `THIRD_PARTY/`, `public/vendor/` và `public/fonts/`.

Tài liệu triển khai: [Cloudflare D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/) và [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

## Kiểm thử đồng thời

Chạy `npm run build` trước `npm test` để kiểm thử đúng mã nguồn đã đóng gói. Đặt `LOPQR_TEST_POSTGRES_URL` trỏ tới PostgreSQL thử nghiệm để chạy thêm kiểm thử tranh chấp UUID. Kiểm thử tạo và xóa một schema riêng. Không dùng cơ sở dữ liệu thật.
