// Each Dashboard socket owns its session. Only widget values leave this module.
const {
  overheatThresholdC,
  forecastStepMinutes,
} = require('./garage-config.cjs')

const groups = [
  'overview',
  'gate',
  'controls',
  'climate',
  'history',
  'forecast',
  'chat',
  'alerts',
  'emails',
]
const authActions = ['login', 'signup']
const authGroups = ['login', 'signup']
const commands = {
  open: ['gate', 'OPEN'],
  close: ['gate', 'CLOSE'],
  on: ['fan', 'ON'],
  off: ['fan', 'OFF'],
}
const minute = 60000
const when = (at) =>
  new Date(at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
const clean = (value) => String(value).replaceAll('<', '‹').replaceAll('>', '›')

async function api(action, body, token) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = 'Bearer ' + token
  const res = await fetch('http://127.0.0.1:1880/garage-api/' + action, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35000),
    redirect: 'error',
  })
  const data = await res.json()
  if (!res.ok)
    throw Object.assign(new Error('API'), {
      status: res.status,
      detail: data.error,
    })
  return data
}

function series(points, hours) {
  const step = hours > 6 ? 10 * minute : minute
  const bins = new Map()
  for (const p of points) {
    const x = Math.floor(p.at / step) * step
    const bin = bins.get(x) || { sum: 0, n: 0 }
    bin.sum += p.temp
    bin.n++
    bins.set(x, bin)
  }
  return [...bins].map(([at, b]) => ({ at, temp: +(b.sum / b.n).toFixed(2) }))
}

function render(session, state, put, now) {
  const s = state || {}
  const env = now - s.env?.at < 90000 ? s.env : null
  const entry = now - s.entry?.at < 10000 ? s.entry : null
  const mode = (v) =>
    ({ ON: 'Bật', OFF: 'Tắt', OPEN: 'Mở', CLOSE: 'Đóng' })[v] || '—'
  put(
    'entry',
    !entry
      ? 'Chờ cảm biến'
      : entry.error
        ? entry.error === 'no_echo'
          ? 'Không có tín hiệu Echo'
          : 'Ngoài tầm đo'
        : entry.distance +
          ' cm · ' +
          (entry.has_car ? 'Có xe đang chờ' : 'Cổng trống'),
  )
  put(
    'distance',
    entry && !entry.error && Number.isFinite(entry.distance)
      ? entry.distance
      : null,
  )
  put('last', 'Lệnh gần nhất: ' + mode(s.gate))
  put('fanLast', 'Lệnh gần nhất: ' + mode(s.fan))
  put('temperature', env?.temp ?? null)
  put('humidity', env?.hum ?? null)
  put(
    'reading',
    env
      ? (env.temp > overheatThresholdC ? 'Quá nhiệt' : 'Trong ngưỡng') +
          ' · ' +
          when(env.at)
      : 'Chưa có số đo mới',
  )
  const f = now - s.forecast?.at < 600000 ? s.forecast : null
  const values = f?.values || []
  put(
    'predicted',
    values.map((temp, i) => ({
      at: f.at + forecastStepMinutes * minute * (i + 1),
      temp,
    })),
  )
  const delta = values[5] - (env?.temp ?? values[0])
  put(
    'trend',
    f
      ? (f.sample ? 'Dữ liệu mẫu · ' : '') +
          `Sau ${values.length * forecastStepMinutes} phút ` +
          values[5].toFixed(1) +
          ' °C · ' +
          (Math.abs(delta) < 0.1 ? 'Ổn định' : delta > 0 ? 'Tăng' : 'Giảm') +
          (values.some((v) => v > overheatThresholdC)
            ? ` · Có thể vượt ${overheatThresholdC} °C`
            : ' · Trong ngưỡng')
      : s.forecastInfo || 'Chờ đủ 12 khoảng đo',
  )
  for (const key of ['alerts', 'emails']) {
    put(
      key,
      (s[key] || []).map((row) => ({
        'Thời gian': when(row.at),
        'Nội dung':
          (key === 'alerts' ? row.temp + ' °C · ' : row.day + ' · ') + row.text,
        'Kết quả': row.sent ? 'Đã gửi' : 'Lỗi',
      })),
    )
  }
  const from = now - session.hours * 3600000
  const merged = new Map()
  for (const p of [...session.rows, ...(s.history || [])]) {
    if (p.at >= from) merged.set(Math.floor(p.at / minute), p)
  }
  const points = [...merged.values()].sort((a, b) => a.at - b.at)
  put('measured', series(points, session.hours))
  put(
    'range',
    session.hours +
      ' giờ · ' +
      points.length +
      ' phút có dữ liệu' +
      (session.hours > 6 ? ' · Trung bình 10 phút' : '') +
      (session.warning || ''),
  )
}

function createDashboard(call = api) {
  // Mỗi socket trình duyệt có một phiên riêng; các widget chỉ nhận dữ liệu của phiên đó.
  const sessions = new Map()
  return async function handle(msg, read, send) {
    const id = msg._client?.socketId
    // key là tên đầu ra của widget_router:
    // control/notice/toast: điều hướng và thông báo; dialog: hội thoại Gemini.
    // entry/distance/last/fanLast: lối vào và lệnh thiết bị.
    // temperature/humidity/reading: DHT11; trend/predicted: dự báo.
    // range/measured: lịch sử nhiệt độ; alerts/emails: nhật ký.
    const emit = (socket, key, payload) =>
      send(key, { _client: { socketId: socket }, payload })
    function close(socket, reason, options = {}) {
      sessions.delete(socket)
      // ui-control chuyển từ nhóm widget bãi xe về nhóm đăng nhập/đăng ký.
      emit(socket, 'control', {
        groups: { show: authGroups, hide: groups },
        ...options.navigation,
      })
      // Xóa bảng hội thoại, nhật ký và hai biểu đồ khi phiên kết thúc.
      for (const key of ['dialog', 'alerts', 'emails', 'measured', 'predicted'])
        emit(socket, key, [])
      // Các ui-text trở về dấu gạch ngang; các ui-gauge trở về rỗng.
      for (const key of [
        'entry',
        'last',
        'fanLast',
        'reading',
        'trend',
        'range',
      ])
        emit(socket, key, '—')
      for (const key of ['distance', 'temperature', 'humidity'])
        emit(socket, key, null)
      // notice hiển thị lý do; toast chỉ hiện khi có chuyển trang.
      emit(socket, 'notice', reason)
      if (options.navigation) emit(socket, 'toast', reason)
    }
    function paint(socket, s) {
      if (!s.token || sessions.get(socket) !== s) return
      if (s.exp <= Date.now())
        return close(socket, 'Phiên hết hạn. Vui lòng đăng nhập lại.')
      // render tạo giá trị cho các widget; cache tránh gửi lại giá trị không đổi.
      render(
        s,
        read(),
        (key, value) => {
          const hash = JSON.stringify(value)
          if (s.cache[key] === hash) return
          s.cache[key] = hash
          emit(socket, key, value)
        },
        Date.now(),
      )
    }
    if (!id) {
      // Inject mỗi giây vẽ lại widget cho tất cả phiên đang mở.
      if (msg.topic === 'tick')
        for (const [socket, s] of sessions) paint(socket, s)
      return
    }
    const action = msg.topic
    const put = (key, value) => emit(id, key, value)
    if (!action && msg.payload === 'lost') return void sessions.delete(id)
    if (!action && msg.payload === 'connect')
      return close(id, 'Đăng nhập bằng email đã xác nhận.')
    if (action === 'logout') return close(id, 'Đã đăng xuất.')
    let s = sessions.get(id)
    const current = () => sessions.get(id) === s
    async function history(hours) {
      // Bộ chọn khoảng xem/Tải lại cập nhật biểu đồ measured và nhãn range.
      const version = ++s.version
      s.hours = hours
      s.warning = ' · Đang tải…'
      s.rows = []
      paint(id, s)
      try {
        const data = await call('history', { hours }, s.token)
        if (!current() || version !== s.version) return
        s.rows = data.history
        s.warning = ''
      } catch (e) {
        if (!current() || version !== s.version) return
        if (e.status === 401) throw e
        s.warning = ' · Lỗi Supabase, chỉ có dữ liệu trực tiếp'
      }
      paint(id, s)
    }
    try {
      if (authActions.includes(action)) {
        // Hai ui-form đăng nhập/đăng ký dùng notice để báo tiến trình và lỗi.
        if (
          action === 'signup' &&
          msg.payload?.password !== msg.payload?.confirm
        ) {
          put('notice', 'Mật khẩu xác nhận chưa khớp.')
          return
        }
        const email = String(msg.payload?.email || '').trim()
        s = { hours: 1, version: 0, cache: {}, rows: [], dialog: [] }
        sessions.set(id, s)
        put('notice', 'Đang xác thực…')
        const data = await call(action, {
          email,
          password: msg.payload?.password,
        })
        if (!current()) return
        if (
          action === 'signup' &&
          (data.verify || typeof data.token === 'string')
        ) {
          const notice = data.verify
            ? 'Hãy mở thư xác nhận rồi đăng nhập.'
            : 'Đã tạo tài khoản. Bạn có thể đăng nhập.'
          return close(id, notice, {
            navigation: { page: 'Bãi xe thông minh' },
          })
        }
        const exp =
          JSON.parse(Buffer.from(data.token.split('.')[1], 'base64url')).exp *
          1000
        if (!Number.isFinite(exp) || exp <= Date.now()) throw Error('JWT')
        s.exp = exp
        s.token = data.token
        // Đăng nhập thành công: ui-control hiện các nhóm widget bãi xe.
        put('control', { groups: { show: groups, hide: authGroups } })
        // Wait for Dashboard to mount hidden tables before sending scoped values.
        await new Promise((resolve) => setTimeout(resolve, 300))
        if (!current()) return
        s.cache = {}
        put('dialog', [])
        return await history(1)
      }
      if (!s?.token || s.exp <= Date.now())
        return close(id, 'Vui lòng đăng nhập lại.')
      if (['1', '6', '24', '168', 'refresh'].includes(action))
        return await history(action === 'refresh' ? s.hours : Number(action))
      if (action === 'range' && [1, 6, 24, 168].includes(msg.payload))
        return await history(msg.payload)
      if (Object.hasOwn(commands, action)) {
        // Các nút barie/quạt gọi API command; toast báo kết quả cho phiên này.
        const [device, value] = commands[action]
        await call('command', { device, value }, s.token)
        if (current()) put('toast', 'Đã chuyển lệnh tới MQTT.')
      } else if (action === 'ask') {
        // ui-form Gửi câu hỏi gọi API chat; ui-table dialog hiện hai lượt hội thoại.
        const question = String(msg.payload?.question || '').trim()
        if (!question || s.busy) return
        s.busy = true
        put('toast', 'Gemini đang trả lời…')
        try {
          const { answer } = await call('chat', { question }, s.token)
          if (!current()) return
          s.dialog = [
            ...s.dialog,
            { speaker: 'Bạn', text: clean(question) },
            { speaker: 'Gemini', text: clean(answer) },
          ].slice(-20)
          put('dialog', s.dialog)
        } finally {
          s.busy = false
        }
      }
    } catch (e) {
      if (!current()) return
      const error = clean(
        e.detail || 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.',
      )
      if (!s?.token || e.status === 401) close(id, error)
      else put('toast', error)
    }
  }
}
module.exports = { createDashboard }
