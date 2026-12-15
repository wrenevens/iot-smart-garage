# Bãi đậu xe thông minh · Nhóm 19

[Dashboard](http://127.0.0.1:1880/ui/garage) · [Editor Node-RED](http://127.0.0.1:1880) · [FastAPI](http://127.0.0.1:8000/docs) · [Báo cáo](report/19_24127491_24127042_FINAL.pdf)

## Chạy trên laptop Windows

Dùng Node.js 24, Node-RED 5, FlowFuse Dashboard 2 (đã thử 1.36.0), Docker Desktop và Python 3.12. Laptop hiện đã có môi trường riêng trong repo. Trên máy khác, chạy `python -m venv .venv` rồi `.\.venv\Scripts\python.exe -m pip install -r ai/requirements.txt`. Kiểm tra `@flowfuse/node-red-dashboard` trong Manage palette.

1. Mở Docker Desktop và chạy `docker start hivemq` nếu container hiện có đã dừng. Trên máy mới cần tạo broker, mở TCP 1883 cho ESP32 trong LAN tin cậy.
2. Dùng `.env` ở thư mục gốc. Trên máy mới sao chép [.env.example](.env.example) thành `.env`. Nếu cấu hình cũ đang ở `node-red/.env`, chuyển lên thư mục gốc khi ở đó chưa có `.env`.
3. Trong PowerShell ở thư mục repo chạy `.\start.ps1`. Lần đầu script cài Nodemailer bằng npm. Script khởi động FastAPI trên 8000 và Node-RED trên 1880, dùng trực tiếp [flows.json](node-red/flows.json). Không import lần hai. Nếu hai cổng đang chạy, mở Dashboard. Muốn nạp lại thay đổi trong .env, dừng phiên cũ trước. Dùng Ctrl+C với cửa sổ đang chạy hoặc [stop.ps1](stop.ps1) cho phiên chạy ẩn của dự án.
4. Vào **Đăng nhập** bằng email và mật khẩu Supabase Auth. Khi đăng ký mới, mở email xác nhận trên laptop chạy Node-RED. Trong Supabase, kiểm tra **Authentication → URL Configuration → Site URL** là `http://127.0.0.1:1880/ui/garage` cho bản chạy cục bộ. Xem trạng thái tài khoản trong **Authentication → Users**. Các nút ở tab **Bãi xe • kiểm tra MQTT** trong editor có thể điều khiển thiết bị thật.
5. Node-RED và FastAPI chỉ lắng nghe trên laptop. Không công khai editor hoặc broker. MQTT LAN cổng 1883 chưa mã hóa, không dùng cấu hình này cho bãi xe vận hành thật.

## Cấu hình từng dịch vụ

| Biến trong .env | Cách dùng |
|---|---|
| SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY | Supabase Auth dùng email. Mọi tài khoản có email xác nhận đều được điều khiển, kể cả tài khoản đăng ký mới. Giới hạn đăng ký trong Supabase nếu chỉ dành cho nhóm. |
| SUPABASE_SECRET_KEY | Chỉ cho backend đọc, ghi và lấy danh sách email từ Auth. Không đưa vào widget hay Git. |
| NTFY_TOPIC | Trong app ntfy, chọn Subscribe, nhập đúng tên topic ngẫu nhiên đã tạo, máy chủ ntfy.sh. Tên khó đoán không thay thế kiểm soát truy cập. |
| GMAIL_USER, GMAIL_APP_PASSWORD | Email người gửi và mật khẩu ứng dụng Google. Báo cáo được gửi riêng cho từng tài khoản Supabase Auth đã xác nhận email và còn hoạt động. Tài khoản có `app_metadata.garage_role = "demo"` được bỏ qua. |
| TZ | Asia/Ho_Chi_Minh. Máy phải thức, có mạng và dịch vụ đang chạy lúc 22h. Số liệu từ 00h đến giờ gửi. Bấm nút inject lịch bằng tay sẽ yêu cầu gửi thật. |
| GEMINI_API_KEY, GEMINI_MODEL | Điền khóa và tên model hỗ trợ generateContent có trong tài khoản, bỏ tiền tố models/. Câu hỏi, số đo và dự báo được gửi đến Gemini khi hỏi. |
| PREDICT_URL | http://127.0.0.1:8000/predict |

Dự án Supabase hiện tại đã có bảng và quyền backend. Với cơ sở dữ liệu mới, chạy các file trong [supabase/migrations](supabase/migrations) theo thứ tự tên file. Supabase Auth quản lý tài khoản. Lịch sử, dự báo và báo cáo dùng chung số đo của một bãi xe, chỉ lọc theo thời gian.

## Dashboard 2

Tab **Dashboard • Bãi xe** dùng widget FlowFuse trên trang `/ui/garage`. Bấm **Tạo tài khoản** để mở `/ui/signup`. Đăng ký thành công đưa bạn về trang đăng nhập. Chỉnh nhóm trong Dashboard 2 → Layout. [dashboard.cjs](node-red/dashboard.cjs) giữ phiên theo socket ở máy chủ, gọi API Node-RED nội bộ trên cổng 1880 và chỉ cập nhật widget của phiên đó.

Trên Linux, từ thư mục repo cài dependency bằng `npm ci --prefix node-red --ignore-scripts`, rồi chạy Node-RED với cấu hình dự án.

```bash
node --env-file=.env "$(command -v node-red)" --settings node-red/settings.cjs -D uiHost=127.0.0.1 node-red/flows.json
```

## Phân công backend

Dùng `start.ps1` để nạp [settings.cjs](node-red/settings.cjs). Các Function trong tab Dữ liệu và dịch vụ gọi [backend.cjs](node-red/backend.cjs) qua `global.get("garageBackend")` trong tiến trình Node-RED. ID 6 ghi env_logs, ID 8 gửi ntfy và ghi alert_logs, ID 9 tổng hợp dữ liệu, gửi Gmail SMTP và ghi daily_reports, email_logs. Chỉ ID 12 gọi FastAPI qua `POST /predict`. Khởi động lại sau khi sửa module hoặc .env.

Trong tab **Dữ liệu và dịch vụ**, bấm Inject `TEST DHT11: 31 °C`, `39 °C` hoặc `38 °C` để thử luồng nhận số đo, lưu Supabase và xét cảnh báo. Bấm `39 °C` lần đầu để thử ntfy; bấm `38 °C` rồi `39 °C` để thử một đợt cảnh báo mới. Ba nút `TEST HC-SR04` thử trạng thái có xe, trống và lỗi echo trên Dashboard. Các nút này đưa dữ liệu thẳng vào backend, không phát MQTT và không tự chạy. **Số đo DHT11 thử được ghi vào env_logs và báo cáo như số đo thật; nút 39 °C có thể gửi ntfy thật.** Chỉ bấm trong môi trường thử nghiệm hoặc xóa các bản ghi thử sau đó.

## ESP32-C6 Super Mini

- Arduino IDE chọn **ESP32C6 Dev Module**, bật **USB CDC On Boot**. Cài PubSubClient, ArduinoJson 7, DHT sensor library của Adafruit và Adafruit Unified Sensor.
- Nạp [garage.ino](firmware/garage/garage.ino). IDE tự ghép [sensors.ino](firmware/garage/sensors.ino) và [actuators.ino](firmware/garage/actuators.ino). [hardware_test.ino](firmware/hardware_test/hardware_test.ino) dùng để thử riêng, nhận lệnh qua Serial 115200, không in log và không kết nối MQTT. Dùng `a/s/d` thử servo, `r/0` bật relay 3 giây hoặc tắt, `1/2` bật hoặc tắt LED, `x` tắt các đầu ra.
- Trên máy mới sao chép [secrets.example.h](firmware/garage/secrets.example.h) thành secrets.h. Đặt Wi-Fi 2,4 GHz và MQTT_HOST bằng IPv4 của card Wi-Fi laptop (ipconfig), không lấy vEthernet hoặc 127.0.0.1. Khi đổi IP, sửa rồi nạp lại.
- Đấu dây khi tắt nguồn. Kiểm tra ECHO 5V qua chia áp xuống mức 3,3V. Dùng nguồn phù hợp cho servo, chung GND tín hiệu, relay nhận được logic 3,3V. Kiểm tra relay chưa nối tải và tháo tay barie khi thử góc lần đầu.

| Tín hiệu | GPIO | Kiểm tra |
|---|---|---|
| HC-SR04 TRIG / ECHO | 8 / 9 | Thử vật gần và xa mốc 30 cm, rút tín hiệu để thử lỗi Echo khi đã tắt nguồn |
| SG90 | 14 | OPEN giữ mốc 1.000 µs. CLOSE dùng 1.500 µs để thử quay 45° ngược chiều kim đồng hồ khi nhìn vào trục. Kiểm tra khi tháo thanh và hiệu chỉnh GATE_CLOSE_OFFSET_US theo servo thực tế. Chỉ chạy khi có lệnh. |
| IN relay | 2 | Kích HIGH mặc định, đổi RELAY_ACTIVE_LOW nếu module kích LOW |
| Quang trở AO | 3 | Đọc ADC mỗi 250 ms. Chỉnh DARK_THRESHOLD trong garage.ino. |
| LED | 15 | LED rời nối tiếp 330 Ω. ADC > 3500 bật đèn, ADC ≤ 3500 tắt đèn. |
| DHT11 DATA | 4 | Gửi nhiệt độ, độ ẩm mỗi 60 giây, thử lại sau 5 giây nếu lỗi |

GPIO8, 9 và 15 là các chân strapping. Nếu khởi động không ổn định, kiểm tra mạch ngoài lúc reset. Một số bo dùng chung GPIO15 với LED có sẵn. Không đưa 5 V trực tiếp vào GPIO.

## Kiểm tra luồng dữ liệu

| Topic MQTT | Dữ liệu |
|---|---|
| parking/entry/distance | `{"distance":25,"has_car":true,"source":"hc-sr04"}` mỗi giây. Lỗi đo trả null và mã lỗi. |
| parking/basement/env | `{"temp":31,"hum":65,"source":"dht11"}`. Các nút TEST trong tab backend đưa mẫu cùng định dạng trực tiếp vào luồng xử lý. |
| parking/entry/gate | `{"gate":"OPEN"}` hoặc `{"gate":"CLOSE"}` |
| parking/basement/fan | `{"fan":"ON"}` hoặc `{"fan":"OFF"}` |
| parking/device/status | Cờ online, Last Will khi mất kết nối |
| parking/device/outputs | Lệnh đã áp dụng ở ESP32 và mức LED, chưa xác nhận vị trí thật |

1. So sánh Debug parking/# và Dashboard. Có thể chạy `node node-red/distance.cjs` để xem riêng [khoảng cách](http://127.0.0.1:18921) trên laptop.
2. DHT11 → Node-RED → Supabase REST API (env_logs). Dashboard tự tải 1 giờ sau khi đăng nhập. Có thể chọn **1 giờ, 6 giờ, 24 giờ, 7 ngày** hoặc nhấn Tải lại để tải lại. Mỗi phiên có khoảng xem riêng. Biểu đồ giữ số đo cuối mỗi phút, gộp theo 10 phút hoặc 1 giờ nếu quá 360 điểm. Thống kê vẫn tính trên dữ liệu từng phút. Dashboard 2 cập nhật widget qua kết nối Socket.IO mỗi giây khi có thay đổi. Khi tải lại trang hoặc kết nối lại, cần đăng nhập lại.
3. Khi vượt 38 °C, ntfy gửi một lần nếu thành công, cho phép cảnh báo lại sau khi về ≤38 °C. Thống kê Gmail đếm số mẫu vượt ngưỡng. Nhật ký giao diện chứa 50 kết quả gần nhất mỗi kênh trong phiên, Node-RED lưu alert_logs, email_logs và daily_reports.
4. Khi Node-RED khởi động, backend tự đọc Supabase từ đầu 12 khoảng 5 phút đã khép lại đến hiện tại. Khoảng đang đo được giữ cho lượt tiếp theo. Mô hình nhận 12 trung vị từ cũ đến mới, trả 6 dự báo. Nếu thiếu khoảng thì chờ MQTT bổ sung, không tự điền. Nếu truy vấn lỗi thì thử lại mỗi phút. Khoảng xem lịch sử không thay đổi đầu vào AI. Chạy `node --test tests/history.test.cjs` để kiểm tra logic này.
5. Kiểm thử với dịch vụ giả bằng `node --test tests/*.test.cjs` và kiểm tra FastAPI bằng `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`. Chỉ kiểm thử thực tế với người nhận đồng ý.

Để thử dự báo ngay, bấm **TEST dự báo: mẫu ngẫu nhiên 60 phút** trong tab backend của Node-RED. Mỗi lần bấm thay 60 mẫu theo phút trong bộ nhớ bằng một chuỗi có nhiệt độ nền, xu hướng và dao động ngẫu nhiên. FastAPI nhận 12 trung vị 5 phút và trả 6 điểm dự báo. Kết quả hiện nhãn **Dữ liệu mẫu** trên Dashboard. Nút này không ghi Supabase và không gửi cảnh báo.

## Báo cáo và mô hình

Nguồn báo cáo ở [bao-cao.md](report/bao-cao.md). Bổ sung ảnh thật mục 2.3 và kiểm tra điểm tự chấm theo từng thành viên. Có thể chỉnh [bản HTML](report/bao-cao.html) và in lại A4, bật nền, không lề, không đầu chân trang của trình duyệt.

Mô hình [Ridge](ai/predict.py) được huấn luyện từ [Temperature Readings – IoT Devices](https://www.kaggle.com/datasets/atulanandjha/temperature-readings-iot-devices). Đặt CSV vào ai/data/raw/IOT-temp.csv rồi chạy `python ai/training/prepare_data.py` và `python ai/training/train_model.py` trong môi trường Python của dự án. MAE trên 51 mẫu thử là 0,275 °C so với 0,297 °C của cách giữ nhiệt độ cuối. Chưa có đánh giá trên dữ liệu DHT11 thực tế.
