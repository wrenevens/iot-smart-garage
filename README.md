# Bãi đậu xe thông minh · Nhóm 19

```text
firmware/garage/
  garage.ino          Khởi tạo ESP32-C6, Wi-Fi, MQTT và vòng lặp chính
  sensors.ino         Phú · HC-SR04, LDR/LED, DHT11
  actuators.ino       Hiếu · servo barie và relay quạt
node-red/
  flows.json          MQTT, khung Dashboard/đăng nhập và các dịch vụ
  .env.example        Các biến Supabase cho backend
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

## MQTT và Supabase

Import [flow](node-red/flows.json) một lần vào Node-RED. Nếu đã import bản cũ, sao lưu các sửa đổi rồi thay tab MQTT cũ để tránh trùng nút và kết nối. Tab **Bãi xe • kiểm tra MQTT** đã có các nút thử. Hai tab còn lại là khung trong editor để thêm node Dashboard và dịch vụ.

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
