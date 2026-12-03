# iot-smart-garage
iot final project

## Dự báo nhiệt độ

Pipeline đã train nằm ở `models/ridge_temperature.joblib`, gồm StandardScaler và Ridge.
Dùng Python 3.12 và các phiên bản thư viện đã ghi trong `models/ridge_temperature_metadata.json` để nạp mô hình. Ví dụ trong Python, chạy từ gốc repo:

```python
import json
from pathlib import Path
import joblib
import pandas as pd

meta = json.loads(Path("models/ridge_temperature_metadata.json").read_text(encoding="utf-8"))
model = joblib.load("models/ridge_temperature.joblib")
# Ví dụ 12 nhiệt độ đại diện cho 12 khoảng 5 phút đã kết thúc, từ cũ đến mới.
history = [29, 29, 29.5, 30, 30, 30, 30.5, 31, 31, 31, 31.5, 32]
x = pd.DataFrame([history], columns=meta["contract"]["features"])
print(model.predict(x)[0])  # 6 khoảng kế tiếp, mỗi khoảng 5 phút
```

Để tái huấn luyện, cài thư viện bằng `python -m pip install -r requirements.txt`, tải CSV từ liên kết trong `data/raw/source.json` vào `data/raw/IOT-temp.csv`, chạy `python scripts/prepare_data.py` rồi `python scripts/train_model.py`. Kết quả đánh giá hiện tại nằm trong `reports/training/metrics.json`.

## MQTT trên laptop

Import `node-red/parking-mqtt-local.json` vào Node-RED rồi bấm Deploy. Flow mẫu dùng HiveMQ Docker qua MQTT cổng 1883 trong mạng LAN. Node-RED chạy trực tiếp trên laptop dùng `127.0.0.1`; ESP32-C6 dùng IPv4 Wi-Fi của laptop và Client ID riêng. Nếu dùng broker Cloud, đổi cả hai client sang hostname Cloud, bật TLS và xác minh chứng chỉ, dùng cổng 8883 và credential của broker.

| Topic | Bên gửi | Payload ví dụ |
|---|---|---|
| `parking/entry/distance` | ESP32 | `{"distance":42.5,"has_car":true}` |
| `parking/basement/env` | ESP32 | `{"temp":31.5,"hum":65}` |
| `parking/entry/gate` | Node-RED | `{"gate":"OPEN"}` hoặc `{"gate":"CLOSE"}` |
| `parking/basement/fan` | Node-RED | `{"fan":"ON"}` hoặc `{"fan":"OFF"}` |

ESP32 đăng ký lại hai topic lệnh sau mỗi lần kết nối. Đặt Retain = false cho lệnh. Bấm **Thử nhiệt độ** rồi xem Debug để kiểm tra broker trước khi gắn ESP32.

## Supabase trên backend

Chạy `supabase/migrations/202612030001_create_env_logs.sql` một lần trong SQL Editor. Hai biến trong `.env.example` cần được truyền vào tiến trình Node-RED. Trên PowerShell, thiết lập chúng trước khi chạy Node-RED trong cùng cửa sổ:

```powershell
$env:SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"
$env:SUPABASE_SECRET_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Supabase secret key' -AsSecureString)).Password
node-red.cmd
```

Flow mẫu hiện chỉ gửi/nhận MQTT. Khi nối nhánh ghi lịch sử, lọc đúng topic `parking/basement/env`, POST JSON gồm `temp` và `hum` tới `/rest/v1/env_logs` trên project URL. Đọc secret key bằng `env.get("SUPABASE_SECRET_KEY")` và truyền vào header `apikey`. Kiểm tra HTTP 201 và bản ghi mới trong Table Editor. Chỉ log mã trạng thái khi kiểm tra HTTP. Khóa backend, mật khẩu MQTT và license key được giữ riêng trên máy của nhóm.
