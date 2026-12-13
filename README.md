# Bãi đậu xe thông minh · Nhóm 19

```text
firmware/garage/
  garage.ino          Khởi tạo ESP32-C6, Wi-Fi, MQTT và vòng lặp chính
  sensors.ino         Phú · HC-SR04, LDR/LED, DHT11
  actuators.ino       Hiếu · servo barie và relay quạt
node-red/
  flows.json          Dashboard 2, đăng nhập, MQTT và các kết nối dịch vụ
  .env.example        Các biến môi trường cho Node-RED
supabase/migrations/  SQL tạo bảng env_logs
ai/
  predict.py          Hàm predict(history) dùng lại model đã train
  model/              Ridge, scaler và thông tin cột đầu vào/đầu ra
  training/           Chuẩn bị dữ liệu, train và kiểm thử
  requirements.txt    Các thư viện Python dùng cho model
report/bao-cao.md     Khung báo cáo và kết quả demo
```

**Phú** phụ trách ID 1, 3, 4, 6, 8, 12. Viết firmware cảm biến trong `sensors.ino`, ghép luồng lưu Supabase/cảnh báo ntfy trong Node-RED và nối hàm dự báo với FastAPI.

**Hiếu** phụ trách ID 2, 5, 7, 9, 10, 11. Viết phần điều khiển trong `actuators.ino`, làm đăng nhập, biểu đồ lịch sử, báo cáo email và chatbot trong Node-RED. Cả hai mở cùng sketch `garage.ino` và thống nhất chân GPIO trước khi đấu.

## Test linh kiện qua Serial Monitor

Mở [hardware_test.ino](firmware/hardware_test/hardware_test.ino), cài DHT sensor library của Adafruit và Adafruit Unified Sensor. Sketch này dùng servo GPIO14, TRIG GPIO18, ECHO GPIO19 (qua chia áp nếu ECHO là 5 V), relay GPIO2, quang trở GPIO3, DHT11 GPIO4 và LED GPIO1. Mở Serial Monitor 115200 và gửi `?` để xem lệnh.

## Thử quạt với ESP32-C6 Super Mini

1. Trong Arduino IDE chọn board ESP32C6 Dev Module (gói esp32 của Espressif). Cài PubSubClient của Nick O’Leary và ArduinoJson bản 7. Nếu đọc Serial qua cổng USB của bo, bật USB CDC On Boot khi menu này có sẵn.
2. Sao chép `firmware/garage/secrets.example.h` thành `secrets.h` cùng thư mục. Điền Wi-Fi 2,4 GHz và IPv4 Wi-Fi của laptop chạy HiveMQ. Đặt MQTT_USER và MQTT_PASSWORD nếu broker yêu cầu xác thực.
3. Sketch MQTT `garage.ino` đang đặt `RELAY_PIN = 8`. Nếu giữ dây như sketch test, đổi thành `RELAY_PIN = 2` trước khi nạp. Dùng module relay có đầu vào tương thích 3,3 V. Nếu relay kích LOW, đặt `RELAY_ACTIVE_LOW = true` trong `garage.ino`. Cấp nguồn module theo nhãn và nối GND chung cho đầu vào điều khiển. Với quạt DC 5 V, nối nguồn +5 V vào COM, NO tới cực dương quạt và cực âm quạt về âm nguồn. GPIO chỉ cấp tín hiệu điều khiển.
4. Nạp `garage.ino`, mở Serial Monitor 115200. Khi thấy `MQTT san sang`, bấm **Bật quạt** rồi **Tắt quạt** trong flow Node-RED. Đối chiếu `Quat: ON/OFF` với quạt thực tế. Firmware đặt quạt tắt lúc khởi tạo, giữ lệnh cuối khi mất kết nối và đăng ký lại topic khi MQTT kết nối lại.

## Chạy giao diện Node-RED

1. Chạy `node-red`, mở [trình chỉnh sửa](http://127.0.0.1:1880). Trong **Manage palette** kiểm tra đã cài `@flowfuse/node-red-dashboard` (đã thử với 1.36.0).
2. Chọn **Import → select a file to import**, chọn [flows.json](node-red/flows.json), bấm **Import → Deploy**. Nếu đã nhập bản cũ, xuất bản sao trước khi thay ba tab của dự án để tránh trùng route và Client ID. Giữ nguyên các flow khác.
3. Mở [giao diện bãi xe](http://127.0.0.1:1880/ui/garage). Chọn **Xem thử với dữ liệu mẫu** để thử các nút ngay cả khi chưa cấu hình dịch vụ. Thao tác này chỉ thay đổi dữ liệu trong trình duyệt. Các nút trong tab editor **Bãi xe • kiểm tra MQTT** vẫn gửi lệnh thật.
4. Để chỉnh giao diện, mở node **Giao diện • /ui/garage** trong tab **Dashboard và đăng nhập**. Phần `template` là bố cục, `script` xử lý thao tác và `style` định dạng. Tab **Dữ liệu và dịch vụ** nhận MQTT và kết quả dự báo.

### Kết nối dữ liệu thật

Sao chép [mẫu](node-red/.env.example) thành `node-red/.env` và điền các giá trị cần dùng. Với Node.js 24 trên Windows, dừng phiên Node-RED đang chạy và khởi động từ thư mục gốc repo bằng PowerShell để nạp biến môi trường.

```powershell
node --env-file=node-red/.env "$env:APPDATA\npm\node_modules\node-red\red.js"
```

- **Đăng nhập** dùng `SUPABASE_URL` và `SUPABASE_PUBLISHABLE_KEY` của dự án Supabase bật Email Auth. Email đã xác nhận có trong `GARAGE_OPERATORS` mới gửi được lệnh. Các tài khoản khác chỉ xem dữ liệu và hỏi trợ lý. Phiên nằm trong bộ nhớ trang, cần đăng nhập lại khi tải lại trang hoặc token hết hạn.
- **Cảm biến và điều khiển** cập nhật mỗi 5 giây. Sau 90 giây không có số đo mới, UI báo mất tín hiệu. Trạng thái quạt và barie là lệnh gần nhất trên MQTT. Việc bảo vệ API Dashboard không thay thế xác thực cho editor và broker. Chỉ dùng cấu hình mặc định trên máy cục bộ.
- **Lịch sử** hiển thị số đo cuối mỗi phút trong 60 phút gần nhất. **Tải từ Supabase** đọc tối đa 1.000 bản ghi mới nhất trong giờ qua bằng `SUPABASE_SECRET_KEY`. Flow chưa tự ghi vào bảng.
- **Dự báo** gửi `{"history":[...]}` tới `PREDICT_URL` khi đủ 12 khoảng 5 phút liên tiếp từ MQTT. Endpoint cần trả về mảng 6 số hoặc `{"predictions":[...]}`. Nút tải lịch sử chỉ cập nhật biểu đồ.
- **Trợ lý** dùng `GEMINI_API_KEY` và `GEMINI_MODEL` (tên model, bỏ tiền tố `models/`). Khi người dùng hỏi, Node-RED gửi câu hỏi kèm số đo, lệnh gần nhất và dự báo cho Gemini.
- **Nhật ký** giữ 50 kết quả gần nhất mỗi loại trong bộ nhớ. Sau khi có luồng gửi ntfy và Gmail lúc 22 giờ, nối `link out` đến **Kết quả gửi ntfy / Gmail** và truyền kết quả thật theo mẫu dưới đây. Giao diện chưa tự gửi thông báo.

| msg.topic | msg.payload |
|---|---|
| `alerts` | `{"temp":39.2,"text":"Hầm xe quá nhiệt","sent":true}` |
| `emails` | `{"day":"13/12/2026","text":"Nhiệt độ trung bình 31 °C","sent":false}` |

## MQTT và Supabase

| Topic | Bên gửi | Ví dụ payload |
|---|---|---|
| `parking/entry/distance` | ESP32 | `{"distance":42.5,"has_car":true}` |
| `parking/basement/env` | ESP32 | `{"temp":31.5,"hum":65}` |
| `parking/entry/gate` | Node-RED | `{"gate":"OPEN"}` hoặc `{"gate":"CLOSE"}` |
| `parking/basement/fan` | Node-RED | `{"fan":"ON"}` hoặc `{"fan":"OFF"}` |

Với HiveMQ Docker, Node-RED chạy trên Windows kết nối tới `127.0.0.1:1883`. ESP32 dùng IPv4 Wi-Fi của laptop và Client ID riêng. Giữ Retain tắt cho lệnh. Khi chuyển sang Cloud, cả hai client dùng hostname của broker, TLS cổng 8883 và MQTT credential.

Chạy [SQL](supabase/migrations/202612030001_create_env_logs.sql) một lần trong Supabase SQL Editor. Đặt `SUPABASE_URL` và `SUPABASE_SECRET_KEY` trong môi trường chạy Node-RED theo [mẫu](node-red/.env.example). Khi thêm nhánh lưu lịch sử, chỉ gửi bản tin `parking/basement/env` đến `/rest/v1/env_logs`. Giữ key thật trên backend.

## Model dự báo

Từ gốc repo, dùng Python 3.12 và chạy `python -m pip install -r ai/requirements.txt`. Thử model với `python -c "from ai.predict import predict; print(predict([30.0] * 12))"`. Đầu vào là 12 trung vị của 12 khoảng 5 phút liên tục, từ cũ tới mới. Kết quả gồm 6 khoảng cho 30 phút tiếp theo. Hàm đã sẵn sàng để Phú gọi trong endpoint FastAPI `POST /predict`.

Để tái huấn luyện, tải [bộ dữ liệu Kaggle](https://www.kaggle.com/datasets/atulanandjha/temperature-readings-iot-devices) vào `ai/data/raw/IOT-temp.csv`, chạy `python ai/training/prepare_data.py` rồi `python ai/training/train_model.py`. Kết quả lần train ban đầu trên 51 mẫu test có MAE 0,275 °C, so với 0,297 °C khi giữ nguyên nhiệt độ gần nhất. Kết quả cần được kiểm tra thêm trên dữ liệu DHT11 thật.
