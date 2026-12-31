# Bản đồ Tấn công Mạng Toàn cầu (Global Cyberattack Map)

Ứng dụng web tĩnh (static web — thuần HTML, CSS, JavaScript, không cần build step) giúp theo dõi, trực quan hóa và tra cứu danh sách các cuộc tấn công mạng nhắm vào tổ chức trên toàn cầu.

## Tính năng chính

- **Bản đồ mật độ theo quốc gia (Choropleth World Map)**:
  - Quốc gia có càng nhiều sự cố trong khoảng thời gian chọn sẽ càng chuyển sắc đỏ đậm (thang 6 mức từ xám nhạt `0` tới đỏ thẫm `13+`), hỗ trợ hiển thị cả quần đảo Hoàng Sa và Trường Sa (thuộc Việt Nam) cùng các quốc đảo/vùng lãnh thổ nhỏ như Singapore, Hồng Kông, Andorra, Barbados và Malta.
  - Hỗ trợ phóng to/thu nhỏ, kéo di chuyển bản đồ, di chuột xem thống kê nhanh và nhấn trực tiếp vào quốc gia hoặc chip **Điểm nóng** để lọc danh sách sự cố.
- **Lọc theo khoảng thời gian (mặc định 1 tháng gần nhất)**:
  - Các mốc nhanh: `7 ngày`, `1 tháng` (mặc định), `3 tháng`, `1 năm`, `Tất cả`.
  - Chọn khoảng ngày tùy chỉnh (`Từ ngày` → `Đến ngày`) đồng bộ trực tiếp với bản đồ và danh sách.
- **Thông tin đầy đủ cho từng sự cố**:
  - Thời điểm xảy ra & ngày công bố, Quốc gia & địa điểm, Tổ chức bị ảnh hưởng & lĩnh vực, Thiệt hại (dữ liệu bị lộ, ước tính tài chính/tiền chuộc, gián đoạn vận hành), Loại hình tấn công, Nhóm tấn công/nghi phạm, Phương thức xâm nhập, Mốc thời gian xử lý.
  - **Phân loại & đối chiếu nguồn tin**: tách biệt rõ `Báo chí`, `Bài đăng cá nhân` (blog chuyên gia, MXH, bản tin độc lập), `Báo cáo phân tích`, và `Thông báo chính thức`, đi kèm trạng thái kiểm chứng (`Đã xác minh`, `Đối chiếu đa nguồn`, `Chưa kiểm chứng độc lập`) và đường dẫn tới nguồn gốc.
- **Ghi nhận sự cố & Xuất JSON**:
  - Hỗ trợ thêm sự cố mới trực tiếp trên trình duyệt (lưu vào `localStorage`) để cập nhật bản đồ ngay lập tức và xuất tệp JSON phục vụ cập nhật vào `data/incidents.json`.

## Cấu trúc dự án

```text
cyberattack-map/
├── index.html             # Trang chính
├── css/styles.css         # Hệ thống giao diện & màu bản đồ
├── js/
│   ├── countries.js       # Danh mục mã ISO-3166 & tên quốc gia tiếng Việt
│   ├── map.js             # Thành phần bản đồ thế giới tương tác (SVG + zoom/pan)
│   └── app.js             # Quản lý bộ lọc thời gian, bảng/thẻ, ngăn kéo chi tiết
├── data/incidents.json    # Bộ dữ liệu tĩnh các cuộc tấn công mạng (351 sự cố, 2021–2026)
└── vendor/                # Thư viện bản đồ đóng gói sẵn (d3-array, d3-geo, topojson-client, countries-110m.json)
```

## Chạy cục bộ & Triển khai

Vì ứng dụng dùng `fetch()` để đọc `data/incidents.json` và `vendor/countries-110m.json`, hãy mở thông qua bất kỳ máy chủ tĩnh nào:

```bash
python3 -m http.server 8080
```

Sau đó truy cập `http://localhost:8080`. Có thể triển khai trực tiếp lên **GitHub Pages**, **Cloudflare Pages**, hoặc **Netlify** mà không cần bước build.

## Cập nhật dữ liệu

Chỉnh sửa trực tiếp mảng `incidents` trong `data/incidents.json` hoặc dùng nút **Ghi nhận sự cố** → **Xuất JSON** ngay trên giao diện.
