// Trang kiểm tra cục bộ, chỉ đọc bản tin gắn source của firmware HC-SR04.
const http = require('node:http')
const path = require('node:path')
const mqtt = require(
  require.resolve('mqtt', {
    paths: [
      __dirname,
      path.join(process.env.APPDATA || '', 'npm/node_modules/node-red'),
    ],
  }),
)
const topic = 'parking/entry/distance'
const client = mqtt.connect('mqtt://127.0.0.1:1883')
let ready = false
let last = null
client.on('connect', () =>
  client.subscribe(topic, (err, grants) => {
    ready = !err && grants?.[0]?.qos === 0
  }),
)
client.on('close', () => {
  ready = false
  last = null
})
client.on('error', (err) => console.error(err.message))
client.on('message', (_, bytes, packet) => {
  if (packet.retain || bytes.length > 512) return
  let p
  try {
    p = JSON.parse(bytes.toString())
  } catch {
    return
  }
  if (p?.source !== 'hc-sr04') return
  if (p.error === 'no_echo' || p.error === 'out_of_range') {
    last = { error: p.error, at: Date.now() }
  } else if (Number.isFinite(p.distance) && typeof p.has_car === 'boolean') {
    last = { cm: p.distance, car: p.has_car, at: Date.now() }
  }
})

const page = `<!doctype html><html lang="vi"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Giám sát cổng vào</title>
<style>
body{margin:0;background:#eff5fa;color:#183853;font:16px system-ui;display:grid;place-items:center;min-height:100vh}
main{background:white;text-align:center;padding:32px 5vw;border-radius:20px;border-top:5px solid #098c82;box-shadow:0 12px 45px #173b5615}
h1{font-size:23px}strong{font-size:48px;color:#08786f}p{font-weight:600}
small,code{color:#53728a}code{display:block;margin-top:26px}
</style><main><small>HC-SR04 · ESP32-C6</small><h1>Giám sát cổng vào</h1>
<strong id="cm">—</strong> cm<p id="label">Đang kết nối…</p>
<small id="time"></small><code>parking/entry/distance</code></main>
<script>
async function update(){
  const cm=document.querySelector('#cm'), label=document.querySelector('#label')
  try {
    const {ready,last}=await (await fetch('/state')).json()
    cm.textContent=last?.cm?.toFixed(1) ?? '—'
    label.textContent=!ready?'Chờ HiveMQ':!last?'Chờ số đo từ ESP32':
      last.error==='no_echo'?'Không nhận được Echo':last.error?'Ngoài tầm đo':
      last.car?'Có xe đang chờ':'Cổng trống'
    document.querySelector('#time').textContent=last?'Cập nhật '+new Date(last.at).toLocaleTimeString('vi-VN'):''
  }catch{cm.textContent='—';label.textContent='Mất kết nối trang kiểm tra'}
  setTimeout(update, 500)
}
update()
</script></html>`
http
  .createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/state') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(
        JSON.stringify({
          ready,
          last: last && Date.now() - last.at < 5000 ? last : null,
        }),
      )
    }
    if (req.url !== '/') {
      res.writeHead(404)
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(page)
  })
  .listen(18921, '127.0.0.1', () => console.log('http://127.0.0.1:18921'))
