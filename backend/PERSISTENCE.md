# Giữ dữ liệu Quán Thịt POS khi triển khai lại

Dùng một tiến trình máy chủ với một PostgreSQL riêng, duy trì cùng DATABASE_URL giữa các lần triển khai. Không đặt URL hoặc mật khẩu vào Git. Trên Render, thiếu kết nối, bản ghi main bị thiếu hoặc dữ liệu không hợp lệ sẽ ngăn khởi động. Chạy cục bộ không cấu hình PostgreSQL vẫn dùng tệp như trước.

## Chuyển lần đầu từ máy chủ cũ

1. Trước khi merge, tắt Auto-Deploy. Không khởi động lại dịch vụ cũ. Kiểm tra dữ liệu còn đủ và đồng bộ tất cả thiết bị. Dừng bán hàng trong suốt lúc chuyển và kiểm tra.
2. Dùng Node 20+ ở bản sao nhánh này trên máy tin cậy. Chạy npm ci --prefix backend rồi node --test backend/pos-storage.test.cjs.
3. Cấp DATABASE_URL của PostgreSQL trống có TLS, POS_OWNER và POS_PASSWORD của chủ quán qua biến môi trường tạm trên máy tin cậy. Không đưa hai biến đăng nhập POS lên Render. Chạy node backend/pos-transfer.cjs để xem số lượng và đối chiếu với quán. Nếu sai hoặc nguồn đã trống thì dừng.
4. Chạy node backend/pos-transfer.cjs --transfer. Công cụ lấy dữ liệu trực tiếp qua API chủ quán tại quan-thit-pos.onrender.com, không xuất tệp. Kiểm tra lại nguồn trước khi commit và từ chối ghi đè đích. Xóa biến tạm sau khi dùng. Nếu lỗi thì chưa triển khai.
5. Sau khi chuyển thành công, giữ nguyên thời gian ngừng ghi, lưu DATABASE_URL trên Render chưa triển khai, rồi đưa bản sửa lên main và triển khai cùng cấu hình mới. Không để bản cũ chạy trên cùng cơ sở dữ liệu.
6. Kiểm tra /api/v1/health có persistentDb=true, đối chiếu món, đơn, nhân viên, bàn, sổ quỹ và thử triển khai lại trước khi mở bán. Chỉ bật lại tự triển khai sau khi kiểm tra xong.

## Vận hành

Dữ liệu nằm trong quanthit_state, khóa main. Khi xảy ra xung đột phiên bản hoặc lỗi ghi, API trả 503. Kiểm tra đơn trước khi thử lại. Xác nhận đúng PostgreSQL và khởi động lại tiến trình lỗi. Tránh triển khai khi đang ghi đơn. Không chạy nhiều bản máy chủ đồng thời. Theo dõi hạn mức và sao lưu riêng. Các kiểm thử tự động dùng PostgreSQL mô phỏng.

## Bản sao trước khi cập nhật

Khi Render cung cấp `RENDER_GIT_COMMIT`, máy chủ giữ một bản sao PostgreSQL cho mỗi phiên bản tại `quanthit_state`, khóa `before:<commit>`. Khởi động lại cùng phiên bản không ghi đè bản sao đó. Theo dõi dung lượng vì mỗi bản sao chứa toàn bộ dữ liệu. Giới hạn quyền truy cập như với dữ liệu chính. Sao lưu độc lập ngoài cơ sở dữ liệu vẫn cần thiết. Không dùng bản sao cũ để ghi đè đơn mới.

Máy chủ nội bộ dùng tệp JSON giữ bản hợp lệ lúc khởi động ở `DATA_FILE.before-upgrade`. Đặt `POS_REQUIRE_EXISTING_DATA=1` sau khi khởi tạo lần đầu để chặn khởi động khi thiếu tệp. Nếu tệp hỏng, giữ cả hai tệp, đối chiếu bản sao và lịch sử giao dịch trước khi phục hồi.

Khi cập nhật iPhone, giữ nguyên định danh ứng dụng và cài đè. Không gỡ ứng dụng trước. Với web ngoại tuyến, giữ nguyên tên miền và hồ sơ trình duyệt. Không xóa dữ liệu trang. Sao lưu từ tài khoản chủ quán trước khi cập nhật.
